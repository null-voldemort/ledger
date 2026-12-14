import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-employee-contact-test-'));
process.env.PACE_DATA_DIR = TMP_DIR;

const { employeePatchFromRequest, validateEmployeeInput } = await import('../server/validation');
const { db } = await import('../server/db');

test.after(async () => {
  await db.ready();
  const raw = (db as any).sqlite?.raw;
  if (raw) {
    try { raw.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* already closed */ }
    try { raw.close(); } catch { /* keep the original result */ }
  }
  fs.rmSync(TMP_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('partial employee updates preserve phone, email and other omitted fields', async () => {
  const admin = db.bootstrapFirstAdmin({
    username: 'admin',
    displayName: 'Finance Admin',
    password: 'SecureEmployeeTest#2026',
  });
  const savedDepartment = db.upsertDepartment({ name: 'Operations' }, admin);
  assert.equal(db.getDepartments().some((item: any) => item.id === savedDepartment.id && item.active), true);

  const created = db.createEmployee(validateEmployeeInput({
    name: 'Test Employee',
    role: 'Technician',
    department: 'Operations',
    branch: 'EDC-PROJECT',
    phone: '+8801711000000',
    email: 'employee@example.com',
    notes: 'Keep contact details',
    joinedDate: '2026-12-01',
  }), admin);

  assert.equal(created.phone, '+8801711000000');
  assert.equal(created.email, 'employee@example.com');
  assert.equal(created.department, savedDepartment.name);

  // Simulate the photo-only PATCH used by the employee profile avatar action.
  const photoBody = { photoUrl: 'data:image/png;base64,AAAA' };
  const afterPhoto = db.updateEmployee(
    created.id,
    employeePatchFromRequest(photoBody, validateEmployeeInput(photoBody, true)),
    admin,
  );
  assert.equal(afterPhoto.phone, '+8801711000000');
  assert.equal(afterPhoto.email, 'employee@example.com');
  assert.equal(afterPhoto.role, 'Technician');
  assert.equal(afterPhoto.department, savedDepartment.name);
  assert.equal(afterPhoto.branch, 'EDC-PROJECT');
  assert.equal(afterPhoto.notes, 'Keep contact details');

  const fieldDepartment = db.upsertDepartment({ name: 'Field Operations' }, admin);
  const departmentBody = { department: fieldDepartment.name };
  const afterDepartmentChange = db.updateEmployee(
    created.id,
    employeePatchFromRequest(departmentBody, validateEmployeeInput(departmentBody, true)),
    admin,
  );
  assert.equal(afterDepartmentChange.department, fieldDepartment.name);
  assert.equal(afterDepartmentChange.branch, 'EDC-PROJECT');

  // Simulate the loan-limit-only PATCH from the Employees screen.
  const limitBody = { loanLimit: '5000' };
  const afterLimit = db.updateEmployee(
    created.id,
    employeePatchFromRequest(limitBody, validateEmployeeInput(limitBody, true)),
    admin,
  );
  assert.equal(afterLimit.phone, '+8801711000000');
  assert.equal(afterLimit.email, 'employee@example.com');
  assert.equal(afterLimit.loanLimitPaisa, 500_000);

  // An explicit empty string must still be able to clear a contact field.
  const clearBody = { phone: '', email: '' };
  const afterClear = db.updateEmployee(
    created.id,
    employeePatchFromRequest(clearBody, validateEmployeeInput(clearBody, true)),
    admin,
  );
  assert.equal(afterClear.phone, '');
  assert.equal(afterClear.email, '');
});
