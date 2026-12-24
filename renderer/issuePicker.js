(function initTempoIssuePicker(globalScope) {
  'use strict';

  // Every mounted picker shares one bounded load of Worklog Buddy's configured
  // issue catalog. Extended project/issue searches remain per-picker so the
  // user's current query and project context never leak between forms.
  const knownIssueLoads = new WeakMap();

  function loadKnownIssues(api) {
    if (!knownIssueLoads.has(api)) {
      const request = Promise.resolve()
        .then(() => api.listIssues())
        .catch((error) => {
          knownIssueLoads.delete(api);
          throw error;
        });
      knownIssueLoads.set(api, request);
    }
    return knownIssueLoads.get(api);
  }

  function normalize(value) {
    return String(value || '').trim().toLowerCase();
  }

  function isIssueKey(value) {
    return /^[A-Z][A-Z0-9_]*-\d+$/i.test(String(value || '').trim());
  }

  function projectKeyFromIssueKey(value) {
    if (!isIssueKey(value)) return '';
    return String(value).trim().split('-')[0].toUpperCase();
  }

  function issueMatches(issue, query) {
    const q = normalize(query);
    if (!q) return true;
    return [issue?.key, issue?.summary, issue?.projectKey, issue?.projectName]
      .some((value) => normalize(value).includes(q));
  }

  function projectMatches(project, query) {
    const q = normalize(query);
    if (!q) return true;
    return [project?.key, project?.name].some((value) => normalize(value).includes(q));
  }

  function mergeIssues(...lists) {
    const merged = new Map();
    for (const list of lists) {
      for (const issue of (list || [])) {
        const id = String(issue?.id || '');
        const key = String(issue?.key || '').toUpperCase();
        const identity = id ? `id:${id}` : (key ? `key:${key}` : '');
        if (identity && !merged.has(identity)) merged.set(identity, issue);
      }
    }
    return Array.from(merged.values());
  }

  function projectsFromIssues(issues) {
    const projects = new Map();
    for (const issue of (issues || [])) {
      const key = String(issue?.projectKey || '').trim();
      if (!key || projects.has(key)) continue;
      projects.set(key, { key, name: issue.projectName || key });
    }
    return Array.from(projects.values()).sort((a, b) => (
      (a.name || a.key).localeCompare(b.name || b.key, undefined, { sensitivity: 'base' })
    ));
  }

  function sortIssues(issues) {
    return (issues || []).slice().sort((a, b) => {
      const projectCompare = (a.projectName || a.projectKey || '').localeCompare(
        b.projectName || b.projectKey || '',
        undefined,
        { sensitivity: 'base' }
      );
      if (projectCompare !== 0) return projectCompare;
      return (a.key || '').localeCompare(b.key || '', undefined, { numeric: true });
    });
  }

  function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  function mount(options = {}) {
    const root = options.root;
    const api = options.api;
    if (!root) throw new Error('Issue picker root is required.');
    if (!api?.listIssues || !api?.searchProjects || !api?.listProjectIssues) {
      throw new Error('Issue picker Jira APIs are unavailable.');
    }

    root.innerHTML = '';
    root.classList.add('tempo-issue-picker');

    const chosen = createElement('div', 'tempo-issue-picker-chosen');
    chosen.hidden = true;
    const chosenCopy = createElement('div', 'tempo-issue-picker-chosen-copy');
    const changeButton = createElement('button', 'btn tempo-issue-picker-change', 'Change issue');
    changeButton.type = 'button';
    changeButton.ariaDescription = 'Choose another issue and keep the time and description.';
    chosen.append(chosenCopy, changeButton);

    const browser = createElement('div', 'tempo-issue-picker-browser');
    const searchRow = createElement('div', 'tempo-issue-picker-search-row');
    const backButton = createElement('button', 'btn tempo-issue-picker-back', 'Projects');
    backButton.type = 'button';
    backButton.ariaDescription = 'Return to all projects and issues.';
    backButton.hidden = true;
    const input = createElement('input', 'tempo-issue-picker-input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.placeholder = 'Search projects or issues…';
    searchRow.append(backButton, input);
    const context = createElement(
      'div',
      'tempo-issue-picker-context',
      'Search known issues or open a project to search all of its Jira issues.'
    );
    const results = createElement('div', 'tempo-issue-picker-results');
    results.setAttribute('role', 'listbox');
    browser.append(searchRow, context, results);
    root.append(chosen, browser);

    const orderIssues = typeof options.orderIssues === 'function'
      ? options.orderIssues
      : sortIssues;
    let localIssues = orderIssues(options.initialIssues || []);
    let chosenIssue = null;
    let selectedProject = null;
    let projectIssues = [];
    let remoteProjects = [];
    let exactIssueMatches = [];
    let generation = 0;
    let debounceTimer = null;
    let remoteSearchPending = false;
    let destroyed = false;

    function emitChange(issue) {
      if (typeof options.onChange === 'function') options.onChange(issue || null);
    }

    function setMessage(message, kind = '') {
      results.innerHTML = '';
      const row = createElement('div', `tempo-issue-picker-state${kind ? ` ${kind}` : ''}`, message);
      results.appendChild(row);
    }

    function issueRow(issue) {
      const row = createElement('button', 'tempo-issue-picker-row tempo-issue-picker-issue');
      row.type = 'button';
      row.setAttribute('role', 'option');
      const key = createElement('span', 'tempo-issue-picker-key', issue.key || `#${issue.id || ''}`);
      const project = createElement(
        'span',
        'tempo-issue-picker-project',
        issue.projectName || issue.projectKey || ''
      );
      const summary = createElement('span', 'tempo-issue-picker-summary', issue.summary || '');
      const select = createElement('span', 'tempo-issue-picker-select', 'Select');
      select.setAttribute('aria-hidden', 'true');
      row.ariaDescription = 'Select ' + key.textContent + ' for this entry.';
      row.setAttribute('aria-selected', 'false');
      row.append(key, project, summary, select);
      row.addEventListener('click', () => choose(issue));
      return row;
    }

    function projectRow(project, remote = false) {
      const row = createElement('button', 'tempo-issue-picker-row tempo-issue-picker-project-row');
      row.type = 'button';
      const key = createElement('span', 'tempo-issue-picker-key', project.key);
      const name = createElement('span', 'tempo-issue-picker-summary', project.name || project.key);
      const badge = createElement(
        'span',
        'tempo-issue-picker-badge',
        remote ? 'Jira project' : 'Project'
      );
      row.ariaDescription = 'Show issues in ' + name.textContent + '.';
      row.append(key, name, badge);
      row.addEventListener('click', () => enterProject(project));
      return row;
    }

    function render() {
      if (destroyed || chosenIssue) return;
      const query = input.value.trim();
      results.innerHTML = '';

      if (selectedProject) {
        const matching = sortIssues(mergeIssues(
          localIssues.filter((issue) => issue.projectKey === selectedProject.key),
          projectIssues
        )).filter((issue) => issueMatches(issue, query)).slice(0, 50);
        context.textContent = `Choose an issue in ${selectedProject.name || selectedProject.key}`;
        if (matching.length === 0) {
          setMessage(remoteSearchPending ? 'Searching Jira issues…' : 'No matching issues in this project.');
          return;
        }
        for (const issue of matching) results.appendChild(issueRow(issue));
        return;
      }

      context.textContent = 'Search known issues or open a project to search all of its Jira issues.';
      const localMatches = localIssues.filter((issue) => issueMatches(issue, query)).slice(0, 50);
      const exactMatches = exactIssueMatches.filter((issue) => issueMatches(issue, query));
      const issues = mergeIssues(exactMatches, localMatches).slice(0, 50);
      const knownProjects = projectsFromIssues(localIssues).filter((project) => projectMatches(project, query));
      const knownKeys = new Set(knownProjects.map((project) => project.key));
      const otherProjects = remoteProjects.filter((project) => !knownKeys.has(project.key));

      for (const project of knownProjects.slice(0, 20)) results.appendChild(projectRow(project));
      for (const project of otherProjects.slice(0, 20)) results.appendChild(projectRow(project, true));
      for (const issue of issues) results.appendChild(issueRow(issue));

      if (!results.childElementCount) {
        setMessage(remoteSearchPending ? 'Searching Jira projects…' : 'No matching issues or projects.');
      }
    }

    async function refreshRemote() {
      const query = input.value.trim();
      const myGeneration = ++generation;
      if (query.length < 2) {
        remoteSearchPending = false;
        remoteProjects = [];
        exactIssueMatches = [];
        render();
        return;
      }

      if (selectedProject) {
        remoteSearchPending = true;
        render();
        try {
          const issues = await api.listProjectIssues({
            projectKey: selectedProject.key,
            query,
            maxResults: 50
          });
          if (destroyed || myGeneration !== generation || input.value.trim() !== query) return;
          projectIssues = mergeIssues(projectIssues, issues);
          remoteSearchPending = false;
          render();
        } catch (error) {
          if (destroyed || myGeneration !== generation) return;
          remoteSearchPending = false;
          setMessage(error?.message || 'Jira issue search failed.', 'error');
        }
        return;
      }

      remoteSearchPending = true;
      render();
      try {
        const requests = [api.searchProjects({ query, maxResults: 20 })];
        if (isIssueKey(query)) {
          requests.push(api.listProjectIssues({
            projectKey: projectKeyFromIssueKey(query),
            query,
            maxResults: 20
          }));
        }
        const [projects, issues = []] = await Promise.all(requests);
        if (destroyed || myGeneration !== generation || input.value.trim() !== query) return;
        remoteProjects = projects || [];
        exactIssueMatches = issues || [];
        remoteSearchPending = false;
        render();
      } catch (error) {
        if (destroyed || myGeneration !== generation) return;
        remoteSearchPending = false;
        setMessage(error?.message || 'Jira search failed.', 'error');
      }
    }

    async function enterProject(project) {
      generation++;
      selectedProject = { key: project.key, name: project.name || project.key };
      projectIssues = localIssues.filter((issue) => issue.projectKey === project.key);
      remoteSearchPending = true;
      input.value = '';
      input.placeholder = `Search ${project.key} issues…`;
      backButton.hidden = false;
      render();
      try {
        const issues = await api.listProjectIssues({ projectKey: project.key, maxResults: 200 });
        if (destroyed || selectedProject?.key !== project.key) return;
        projectIssues = mergeIssues(projectIssues, issues);
        remoteSearchPending = false;
        render();
      } catch (error) {
        if (destroyed || selectedProject?.key !== project.key) return;
        remoteSearchPending = false;
        setMessage(error?.message || `Failed to load ${project.key} issues.`, 'error');
      }
    }

    function leaveProject() {
      generation++;
      selectedProject = null;
      projectIssues = [];
      remoteProjects = [];
      exactIssueMatches = [];
      remoteSearchPending = false;
      input.value = '';
      input.placeholder = 'Search projects or issues…';
      backButton.hidden = true;
      render();
      input.focus();
    }

    function choose(issue, emit = true) {
      chosenIssue = issue || null;
      chosenCopy.innerHTML = '';
      if (chosenIssue) {
        const key = createElement('strong', 'tempo-issue-picker-key', chosenIssue.key || `#${chosenIssue.id || ''}`);
        const summary = createElement('span', 'tempo-issue-picker-summary', chosenIssue.summary || '');
        chosenCopy.append(key, summary);
      }
      chosen.hidden = !chosenIssue;
      browser.hidden = !!chosenIssue;
      if (emit) emitChange(chosenIssue);
    }

    function changeIssue() {
      chosenIssue = null;
      chosen.hidden = true;
      browser.hidden = false;
      leaveProject();
      emitChange(null);
    }

    function setIssues(issues) {
      localIssues = orderIssues(issues || []);
      render();
    }

    input.addEventListener('input', () => {
      generation++;
      clearTimeout(debounceTimer);
      remoteProjects = [];
      exactIssueMatches = [];
      remoteSearchPending = input.value.trim().length >= 2;
      render();
      debounceTimer = setTimeout(refreshRemote, 250);
    });
    backButton.addEventListener('click', leaveProject);
    changeButton.addEventListener('click', changeIssue);

    choose(options.initialIssue || null, false);
    if (!chosenIssue) {
      browser.hidden = false;
      render();
    }

    const initialLoad = loadKnownIssues(api)
      .then((issues) => {
        if (!destroyed) setIssues(mergeIssues(localIssues, issues));
      })
      .catch((error) => {
        if (!destroyed && localIssues.length === 0) {
          setMessage(error?.message || 'Failed to load known issues.', 'error');
        }
      });

    return {
      getIssue: () => chosenIssue,
      setIssue: (issue) => choose(issue),
      beginChange: changeIssue,
      openProject: enterProject,
      setIssues,
      focus: () => (chosenIssue ? changeButton : input).focus(),
      ready: initialLoad,
      destroy: () => {
        destroyed = true;
        generation++;
        clearTimeout(debounceTimer);
        root.innerHTML = '';
        root.classList.remove('tempo-issue-picker');
      }
    };
  }

  const exported = {
    isIssueKey,
    projectKeyFromIssueKey,
    issueMatches,
    projectMatches,
    mergeIssues,
    projectsFromIssues,
    mount
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  if (globalScope) globalScope.TempoIssuePicker = exported;
})(typeof window !== 'undefined' ? window : null);
