(function () {
  try {
    var valid = {
      light: false,
      'cream-blue': false,
      dark: true,
      'midnight-blue': true,
      'obsidian-amber': true,
      mulberry: false,
      neumorphic: false,
    };
    var owner = localStorage.getItem('pace_theme_owner');
    var saved = owner ? localStorage.getItem('pace_theme_pref:' + owner) : null;
    var login = owner ? null : localStorage.getItem('pace_login_theme');
    var theme = login && Object.prototype.hasOwnProperty.call(valid, login) ? login : saved && Object.prototype.hasOwnProperty.call(valid, saved)
      ? saved
      : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = theme;
    if (valid[theme]) {
      document.documentElement.classList.add('dark');
    }
  } catch (e) {}
})();
