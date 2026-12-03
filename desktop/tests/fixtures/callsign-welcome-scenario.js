(async()=>{
  const get=id=>document.getElementById(id);
  const expect=(ok,message)=>{if (!ok) throw Error(message);};
  async function wait(check,message) {
    for (let i=0;i<180;i++) {
      if (check()) return;
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    throw Error(message+' · '+testRequests.join(','));
  }
  const intro=get('callsign-intro-dialog');
  if (fixture.callsignWelcome==='confirmed') {
    await wait(()=>testRequests.includes('link/resume'),'Previously confirmed account should resume');
    expect(!intro.open,'Other devices skip the completed callsign check');
  } else {
    await wait(()=>intro.open,'Returning learner should see the new prompt');
    expect(get('intro-callsign').value==='TEST1' && !get('intro-share').checked,'Keep the previous callsign and sharing choice');
    expect(intro.contains(get('callsign-approve')) && !get('callsign-approve').hidden,'Approve directly inside the prompt');
    expect(get('callsign-notice-copy').textContent.includes('839164'),'Display the comparison code');
    get('callsign-approve').click();
    await wait(()=>window.testApproved==='fixture-request','One tap approves the shown request');
    get('intro-callsign').value='UNKNOWN1';
    get('join-leaderboard').click();
    await wait(()=>!intro.open && testRequests.includes('link/poll'),'An unmatched callsign closes the prompt');
    expect(testState().delivery.learners[testState().activeId].callsignWelcome.done,'Record the completed check');
  }
  const learner=testState().profiles.find(p=>p.id===testState().activeId);
  expect(learner.stats.xp===70 && !learner.leaderboard && learner.callsign==='TEST1','Keep existing progress and sharing');
  expect(!testRequests.includes('scores/visibility') && !testRequests.includes('private/start'),'Opening or confirming must not create a listing or unrelated private account');
  window.testComplete=true;
})().catch(error=>{window.testFailure=error.message;});
