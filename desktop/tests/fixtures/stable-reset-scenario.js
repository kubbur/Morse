(async()=>{
  const by=id=>document.getElementById(id);
  const check=(ok,msg)=>{if (!ok) throw Error(msg);};
  if (by('guidance-dialog').open) by('guidance-close').click();
  check(!by('callsign-intro-dialog').open,'Unexpected repeat registration');
  by('open-progress').click();
  check(by('start-fresh-mac').hidden && !by('delete-all-data').hidden,'Unexpected Mac action in browser');
  check(by('learner-callsign').value==='TEST1' && !by('list-on-leaderboard').checked,'Old callsign or consent restored');
  check(testState().profiles[0].stats.xp===70 && testState().activeId===fixture.state.activeId,'Current browser save lost');
  check(JSON.parse(localStorage.getItem('morse.progress.v1')).profiles[0].stats.xp===142616,'Rewrote prior storage');
  check(!testRequests.includes('private/adopt'),'Attempted to adopt retired save');
  window.testComplete=true;
})().catch(e=>{window.testFailure=e.message;});
