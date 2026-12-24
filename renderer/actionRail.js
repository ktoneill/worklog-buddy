// One order, icon set and active state for all primary destinations.
(() => {
  const tempo = document.querySelector('.rail-brand');
  tempo.onclick = () => window.api.petPicker(false);
  const nav=document.querySelector('.rail-nav');
  const current=nav.dataset.page;
  const pages=[
    ['log','Log Work','openLog','<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></svg>'],
    ['review','Review time','openCheckpointReview','<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="17" rx="3"/><path d="M9 2h6v4H9zM8 13l3 3 5-6"/></svg>'],
    ['timesheet','Timesheet','openTimesheet','<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="17" rx="3"/><path d="M7 2v4m10-4v4M3 9h18M7 13h3m4 0h3M7 17h3"/></svg>'],
    ['kanban','Kanban','openKanban','<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 8v8m4-8v4m4-4v6"/></svg>'],
    ['settings','Settings','openSettings','<svg viewBox="0 0 24 24"><path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></svg>'],

  ];
  for(const [page,label,action,svg] of pages){
    const button=document.createElement('button');
    button.type='button';
    button.className='rail-action';
    button.dataset.page=page;
    button.ariaLabel=label;
    button.innerHTML='<span class="rail-icon" aria-hidden="true">'+svg+'</span><span>'+label+'</span>';
    if(page===current){
      button.classList.add('is-active');
      button.setAttribute('aria-current','page');
    }else if(page==='review'||current==='review'){
      button.onclick=()=>window.api[action]();
    }else{
      // Preserve page-specific navigation handlers and keyboard shortcuts.
      button.id=(current==='timesheet'?'ts-':'btn-')+page;
    }
    if(page==='review'){
      button.id='rail-review';
      button.ariaDescription='Review pending entries and submit approved time.';
      if(current!=='review'){
        const count=document.createElement('span');
        count.className='rail-count';count.hidden=true;
        button.append(count);
        function render(status){
          const n=status.reviewProgress?.count||0;
          count.textContent=String(n);
          count.hidden=!n;
          button.ariaLabel=n?'Review time, '+n+' pending':'Review time';
        }
        window.api.onReminderTick(render);
        window.api.getReminderStatus().then(render).catch(()=>{});
      }
    }
    nav.append(button);
  }
})();
