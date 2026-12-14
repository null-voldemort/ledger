import type { ExpenseCategory, ExpenseCustomFieldValue, ExpenseEntryDetails, ProductPurchaseLine } from '../src/types';
import {
  answerLines, answerText, computeAmountPaisa, describeAnswers, expandSteps, lineTotals, normalizeAnswers, roleAnswer, roleStep, stepError,
  type WorkflowAnswers, type WorkflowData, type WorkflowEffect,
} from '../src/utils/workflow';
import { isIsoDate, type ValidatedEntryInput } from './validation';

const clean = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function sanitizeAnswers(raw: unknown): WorkflowAnswers {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('The entry has no answers.');
  const out: WorkflowAnswers = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>).slice(0, 80)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key)) continue;
    if (Array.isArray(value)) {
      out[key] = value.slice(0, 100).map((line: any) => ({ productId: clean(line?.productId, 64), quantity: clean(line?.quantity, 12), unitPrice: clean(line?.unitPrice, 20) }));
    } else if (typeof value === 'string' || typeof value === 'number') out[key] = clean(value, 500);
  }
  return out;
}

const GROUP_FOR_EFFECT: Record<WorkflowEffect, ValidatedEntryInput['categoryGroup'] | ''> = {
  none: '', salary: 'salary', loan_issue: 'loan_issue', rent: 'rent', stock_in: 'product_purchase',
};

/**
 * The one place where a workflow category becomes a ledger entry. It reads the category's saved steps
 * and rules, so a new category needs no code: the same checks the form ran are repeated here.
 */
export function resolveWorkflowEntry(body: any, category: ExpenseCategory, data: WorkflowData): ValidatedEntryInput {
  const workflow = category.workflow;
  if (!isIsoDate(body?.txDate)) throw new Error('Valid date (YYYY-MM-DD) is required.');
  const supplied = sanitizeAnswers(body?.answers);
  const paymentStep = workflow.steps.find((step) => step.kind === 'payment');
  const suppliedVia = answerText(supplied, 'payVia');
  if (paymentStep?.channels?.length && suppliedVia && !paymentStep.channels.includes(suppliedVia as 'cash')) {
    throw new Error(`${category.name} can only be paid by ${paymentStep.channels.map((c) => (c === 'mobile' ? 'Mobile Banking' : c === 'bank' ? 'Bank' : 'Cash')).join(' or ')}.`);
  }
  const answers = normalizeAnswers(workflow, supplied, data);
  for (const expanded of expandSteps(workflow, answers, data)) {
    const issue = stepError(workflow, expanded, answers, data);
    if (issue) throw new Error(issue);
  }
  const amountPaisa = computeAmountPaisa(workflow, answers, data);
  if (!Number.isSafeInteger(amountPaisa) || amountPaisa <= 0) throw new Error('Amount must be greater than ৳0.00 and within valid limits.');

  const fundStep = workflow.steps.find((s) => s.kind === 'fund')!;
  const remarksStep = workflow.steps.find((s) => s.kind === 'remarks');
  const fundSourceId = answerText(answers, fundStep.key);
  const remarks = remarksStep ? clean(answerText(answers, remarksStep.key), 400) : '';

  const departmentName = roleAnswer(workflow, answers, 'department');
  const employee = data.employees.find((e) => e.id === roleAnswer(workflow, answers, 'employee'));
  const ictPerson = data.ictPeople.find((p) => p.id === roleAnswer(workflow, answers, 'ictPerson'));
  const area = data.areas.find((a) => a.id === roleAnswer(workflow, answers, 'area'));
  const reseller = data.resellers.find((r) => r.id === roleAnswer(workflow, answers, 'reseller'));
  const rentItem = data.rentItems.find((r) => r.id === roleAnswer(workflow, answers, 'rentItem'));
  const company = data.companies.find((c) => c.id === roleAnswer(workflow, answers, 'company'));
  const payeeStep = roleStep(workflow, 'payee');
  const payee = payeeStep ? (payeeStep.kind === 'lookup' ? describeLookup(workflow, payeeStep.key, answers, data) : answerText(answers, payeeStep.key)) : '';

  const department = workflow.ledger?.department || (area ? `Area: ${area.name}` : rentItem ? rentItem.department : departmentName);
  if (!department) throw new Error('This category has no department to record the expense against.');
  const counterparty = workflow.ledger?.counterparty || payee || employee?.name || ictPerson?.name || reseller?.name || company?.name || rentItem?.name || department || category.name;

  const payVia = (answerText(answers, 'payVia') || 'cash') as 'cash' | 'bank' | 'mobile';
  const bankName = payVia === 'bank' ? answerText(answers, 'bankName') : '';
  const bankBranch = payVia === 'bank' ? answerText(answers, 'bankBranch') : '';
  const mobileBanking = payVia === 'mobile' ? answerText(answers, 'mobileProvider') : '';
  const method = payVia === 'cash' ? 'Cash' : payVia === 'mobile' ? mobileBanking : answerText(answers, 'method');

  const billMonth = roleAnswer(workflow, answers, 'billMonth');
  const monthKey = roleAnswer(workflow, answers, 'month') || billMonth || body.txDate.slice(0, 7);
  const rentType = roleAnswer(workflow, answers, 'rentType') === 'urgent' ? 'urgent' : 'regular';
  if (workflow.effect === 'rent') {
    if (!rentItem) throw new Error('Select an office from the Rent list.');
  }
  if (workflow.effect === 'salary' || workflow.effect === 'loan_issue') {
    if (!employee || employee.department.trim().toLowerCase() !== departmentName.trim().toLowerCase()) throw new Error('Select an active employee who belongs to the selected department.');
  }

  const linesStep = roleStep(workflow, 'lineItems');
  const productItems: ProductPurchaseLine[] | undefined = linesStep
    ? lineTotals(answerLines(answers, linesStep.key), data).map(({ valid: _valid, ...line }) => line)
    : undefined;
  const division = roleAnswer(workflow, answers, 'division');
  const details: ExpenseEntryDetails = {
    expenseType: category.name, categoryId: category.id, categorySystemKey: category.systemKey,
    ...(division === 'reseller' || division === 'ict_division' ? { division } : {}),
    ...(area ? { areaId: area.id, areaName: area.name } : {}),
    ...(reseller ? { resellerId: reseller.id, resellerName: reseller.name } : {}),
    ...(ictPerson ? { ictPersonId: ictPerson.id, ictPersonName: ictPerson.name } : {}),
    ...(billMonth ? { billMonthKey: billMonth } : {}),
    ...(roleStep(workflow, 'rentType') ? { rentType } : {}),
    ...(company ? { companyId: company.id, companyName: company.name } : {}),
    ...(roleAnswer(workflow, answers, 'invoiceNo') ? { invoiceNo: roleAnswer(workflow, answers, 'invoiceNo') } : {}),
    ...(roleAnswer(workflow, answers, 'invoiceDate') ? { invoiceDate: roleAnswer(workflow, answers, 'invoiceDate') } : {}),
    ...(productItems ? { productItems } : {}),
  };
  if (category.systemKey === 'custom') {
    const structural = new Set(['payment', 'fund', 'remarks', 'amount']);
    const fields: ExpenseCustomFieldValue[] = [];
    for (const row of expandSteps(workflow, answers, data)) {
      const step = row.step;
      if (row.part || structural.has(step.kind) || step.kind === 'lineItems') continue;
      const value = answerText(answers, step.key);
      const display = step.kind === 'lookup' || step.kind === 'choice' ? describeAnswers(workflow, answers, data).find((r) => r.id === row.id)?.value : undefined;
      fields.push({
        key: step.key, label: step.label, value,
        type: step.source === 'departments' ? 'department' : step.source === 'employees' ? 'employee' : step.kind === 'choice' || step.kind === 'lookup' ? 'select' : (step.kind as ExpenseCustomFieldValue['type']),
        ...(display && display !== value ? { displayValue: display } : {}),
      });
    }
    if (fields.length) details.customFields = fields.slice(0, 30);
  }

  const group = GROUP_FOR_EFFECT[workflow.effect]
    || (['edc_project', 'office_pantry', 'electricity'].includes(category.systemKey) ? category.systemKey as ValidatedEntryInput['categoryGroup'] : 'general');

  return {
    kind: 'expense', txDate: body.txDate, amountPaisa, remarks, monthKey, fundSourceId,
    channel: '', bankName, bankBranch, incomeCategory: '', method, department, category: category.name,
    categoryGroup: group, loanId: '', originalExpenseId: '', employeeId: employee?.id || '', personName: counterparty,
    rentItemId: rentItem?.id || '', payVia, mobileBanking, expenseDetails: details, workflowValidated: true,
  };
}

function describeLookup(workflow: ExpenseCategory['workflow'], key: string, answers: WorkflowAnswers, data: WorkflowData): string {
  return describeAnswers(workflow, answers, data).find((row) => row.id === key)?.value || '';
}
