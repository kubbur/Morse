(async()=>{
  const {Receiver}=await import('./js/shack-radio.mjs');
  const {ShackUI}=await import('./js/shack-ui.mjs');
  const {DEFAULT_SETTINGS}=await import('./js/progress.mjs');
  const wait=async condition=>{
    for(let i=0;i<100;i++) { if (condition()) return; await new Promise(resolve=>setTimeout(resolve,10)); }
    throw Error('Audio output did not follow the paddle');
  };
  // Exercise the staged desktop listener, Practice turn and real Web Audio
  // scheduler. Stand in for physical devices with separate PCM channels.
  const rate=48000, offline=new OfflineAudioContext(3,rate*4,rate);
  const bus=offline.createChannelMerger(3);
  bus.connect(offline.destination);
  const destination=offline.createGain();
  const ctx={state:'suspended',sinkId:'',sampleRate:rate,currentTime:0,destination,
    async setSinkId(id) {
      destination.disconnect();
      destination.connect(bus,0,({local:1,wireless:2})[id] || 0);
      this.sinkId=id;
    },
    async resume(){this.state='running';},async suspend(){this.state='suspended';}};
  for (const name of ['createGain','createBuffer','createBufferSource','createOscillator'])
    ctx[name]=offline[name].bind(offline);
  const receiver=new Receiver(()=>DEFAULT_SETTINGS);
  receiver.audio.context=ctx;
  const radio=Object.assign(Object.create(ShackUI.prototype),{
    receiver,practice:{offset:0},sender:{settings:{...DEFAULT_SETTINGS,wpm:20,farnsworth:20,volume:55}},
    updateReceiver(){},root:document.body,message(value){window.testFailure=value;}
  });
  Object.defineProperty(radio,'canListen',{value:true});
  testOutput('MacBook Air Speakers','Built-in');
  await receiver.unlock();
  if(ctx.sinkId!=='local') throw Error('Receiver followed the wired default on unlock');
  testOutput('AirPods Pro','Bluetooth');
  await wait(()=>ctx.sinkId==='wireless');
  let scheduled=false;
  const create=ctx.createOscillator;
  ctx.createOscillator=()=>{scheduled=true;return create();};
  const reply=radio.playPractice('CQ');
  await wait(()=>scheduled);
  const pcm=await offline.startRendering();
  await reply;
  const peak=channel=>pcm.getChannelData(channel).reduce((max,s)=>Math.max(max,Math.abs(s)),0);
  if (peak(0)!==0 || peak(1)!==0 || peak(2)<.1 || radio.decodedText!=='CQ')
    throw Error('Practice CQ did not reach only the chosen output');
  await receiver.audio.release();
  window.testComplete=true;
})().catch(e=>window.testFailure=e.message);
