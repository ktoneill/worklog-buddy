const demoData = require('./demoData');

function operationalSettings(settings = {}) {
  return demoData.withDemoSettings(settings);
}

function editableSettings(settings = {}) {
  // Keep the editable form isolated from the demo overlay and from accidental
  // mutation by a renderer-facing projection.
  const fields = [
    'jiraBaseUrl',
    'jiraEmail',
    'tempoBaseUrl',
    'jql',
    'jqlQueries',
    'kanbanBoardId',
    'reminderMinutes',
    'dailyTargetHours',
    'maxDailyHours',
    'maxWeeklyHours',
    'defaultLogMinutes',
    'nagAutoDismissSeconds',
    'nagExpandSeconds',
    'nagEmergencySnoozeMinutes',
    'workingHoursStart',
    'workingHoursEnd',
    'idleThresholdMinutes',
    'themePreference',
    'jiraAuthMode',
    'tempoAuthMode',
    'petVisible',
    'remindersEnabled',
    'autoOpenOnReminder',
    'reminderNotification',
    'launchAtLogin',
    'workingHoursEnabled',
    'demoMode',
    'rendererSandboxEnabled',
    'globalShortcutsEnabled',
    'calendarIncludePeople',
    'calendarIncludeBody',
    'shortcuts',
    'workingDays'
  ];
  return Object.fromEntries(
    fields.filter((k) => Object.hasOwn(settings, k)).map((k) => [k, settings[k]])
  );
}

function shouldUseDemoConnection(settings = {}, options = {}) {
  return demoData.isDemoMode(settings) && options.real !== true;
}

function forView(settings, view) {
  const fields = {
    'pet.html': ['demoMode'],
    'index.html': [
      'demoMode',
      'accountId',
      'jiraBaseUrl',
      'jiraEmail',
      'defaultLogMinutes',
      'issueFilters',
      'lastDisplayName'
    ],
    'timesheet.html': ['demoMode', 'accountId', 'jiraBaseUrl', 'defaultLogMinutes'],
    'kanban.html': ['jiraBaseUrl', 'jiraEmail', 'kanbanBoardId', 'defaultLogMinutes']
  };
  return Object.fromEntries((fields[view] || []).map((k) => [k, settings[k]]));
}
module.exports = {
  forView,
  operationalSettings,
  editableSettings,
  shouldUseDemoConnection
};
