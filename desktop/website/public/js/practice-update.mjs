// The worker swaps a complete, integrity-checked asset cache. A page may
// continue using its loaded code until the learner finishes the exercise.
export function watchPracticeUpdates({worker, page, doc, ready, reload}) {
  let controller=worker.controller, pending=false, reloading=false, timer, updating;
  function tryReload() {
    clearTimeout(timer);
    if (!pending || reloading || doc.hidden) return;
    if (!ready()) {
      timer=setTimeout(tryReload,1500);
      return;
    }
    reloading=true;
    reload();
  }
  function changed() {
    if (!worker.controller || worker.controller===controller) return;
    // The first installation claims the current page without needing a reload.
    if (controller) pending=true;
    controller=worker.controller;
    tryReload();
  }
  worker.addEventListener('controllerchange',changed);
  const registration=worker.register('/practice-worker.mjs',{updateViaCache:'none'}).catch(()=>null);
  function check() {
    if (doc.hidden || reloading) return;
    changed();
    tryReload();
    if (!updating && !reloading) {
      updating=registration.then(reg=>reg?.update()).catch(()=>{}).finally(()=>{updating=null;});
    }
  }
  page.addEventListener('online',check);
  page.addEventListener('pageshow',event=>{ if (event.persisted) check(); });
  doc.addEventListener('visibilitychange',check);
  return registration;
}
