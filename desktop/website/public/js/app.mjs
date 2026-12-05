import { mountAccounts } from './account-ui.mjs';
import { setupRotary, paintRotary } from './rotary.mjs';
import { devOrigin, invitationFromLink, serviceOrigin } from './service-origin.mjs';
import { ShackUI } from './shack-ui.mjs';
import { balances, certify, localLifetimeXP, SHACK_UNLOCK_XP, shackUnlocked } from './shack-model.mjs';
import { operatorProfile } from './shack-views.mjs';
import { operatorAchievements } from './operator-achievements.mjs';
import { drawGear } from './shack-gear.mjs';
import { syncProfile } from './sync-data.mjs';
import { MORSE, PROSIGNS, patternFor, LETTERS, DIGITS, PUNCTUATION, KOCH, envelopeAt, gradeAnswer, normalizeText, supportedCharacters } from './morse.mjs';
import { LESSONS, CONTENT, COURSE_LETTERS, COURSE_LEVELS, legacyCourseLevel, earCourseLevelFor, courseStage, courseLevelFor, alphabetFor, isGrowingCourse, isEndless, courseFocus, practiceKey, candidatesFor, randomPrompt, transmissionText } from './lessons.mjs';
import { practiceSpeeds, previousSounds } from './shared-sound.mjs';
import { speedEdit, mirrorSendingSpeed, STORAGE_KEY, DEFAULT_SETTINGS, COURSE_FOCUS_COPIES, loadState, saveState, importState, sanitizeSettings, sanitizeCallsign, newState, resetListeningProgress, resetSendingProgress, startRound, finishRound, recordFirstReview, recordTypedMistakes, localDay, dayStreak, masteryFor, prepareListeningReplay, nextPracticeStep, BADGES, collectedBadges } from './progress.mjs';
import { MorseAudio } from './audio.mjs';
import { createCopySession, recordCopyInput, headCopyResponse, copyResponses, copyFeedback, measuredResponse, responseGoal, sanitizePacing } from './recognition.mjs';
import { chooseSalute, saluteForId } from './celebrations.mjs';
import { lessonGuidance, guidanceKey, acknowledgeGuidance, rememberGuidanceSound, guidanceListenCount, GUIDANCE_LISTENS, beginRecovery, recoveryCharacter, rememberRecoverySound } from './guidance.mjs';
import { confusionPairs, practiceNeeds, visualHelpPhase } from './review.mjs';
import { radioMission, nextRadioStep, rankGoal } from './endless.mjs';
import { browserResetPrefix, learnerCookie, resetStorageSuffix, onlineReset, isResetLearner, newLearnerPrefix } from './online-reset.mjs';
import { Station } from './station.mjs';
import { PracticeStorage } from './practice-storage.mjs';
import { JOURNAL_KEY, recoverJournal } from './origin-move.mjs';
import qrcode from './vendor/qrcode.mjs';
import { sanitizeFocus, beginFocus, endFocus, focusPhase, focusPrompt, focusProgress } from './focus-level.mjs';
import { LISTENING_GOAL, sanitizeListening, activeListening, queueListening, beginListening, leaveListening, listeningPrompt, checkpointSettings, listeningCheckpoint, guidedListeningPractice } from './by-ear.mjs';
import { practiceSessions, sessionDuration, recordSessionAnswer } from './sessions.mjs';
import { SEND_BADGES, earnedSendBadges } from './sending.mjs';
import { watchPracticeUpdates } from './practice-update.mjs';
import { RewardEffects } from './rewards.mjs';
import { SendingUI } from './send-ui.mjs';
import { CallsignLink } from './callsign-link.mjs';
import { rxChapter } from './qso-lessons.mjs';
import { SENDING_LEVELS, sendingLevelLabel } from './sending-course.mjs';

const $ = id => document.getElementById(id);
const $$ = selector => [...document.querySelectorAll(selector)];
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const icon = (name, small = false) => `<svg class="icon${small ? ' small' : ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
let storage;
try { storage = window.localStorage; } catch { storage = { getItem() { throw new Error(); }, setItem() { throw new Error(); } }; }
const CALLSIGN_INTRO_KEY = 'morse.callsign-intro.v1' + resetStorageSuffix;
const linkWebsite = !window.morseMac && location.origin===devOrigin;
let linkReady = !linkWebsite && window.morseMac?.syncMode!=='website', linkChecked = false, linkIntro = false, linkProcessing = false, callsignLink;
let linkMessage = '', linkError = '', comparisonCode = '';
let callsignIntroPending = true;
let callsignIntroBusy = false;
try {
  const marker = storage.getItem(CALLSIGN_INTRO_KEY);
  // An interrupted first visit resumes the prompt. Existing saves keep their
  // privacy choice and are not treated as new learners after this update.
  callsignIntroPending = marker === 'pending' || marker !== 'done' && !storage.getItem(STORAGE_KEY);
} catch { /* Learning remains available when browser storage is blocked. */ }
// Recover an interrupted address move before loading, saving or syncing a
// possibly mixed pair of primary progress and device-journal records.
let interruptedMove = null;
try { if (!browserResetPrefix) interruptedMove = storage.getItem(JOURNAL_KEY); } catch { /* Normal storage warning handles unavailable storage. */ }
if (interruptedMove) {
  try { recoverJournal(storage); }
  catch (error) { location.replace('/move-progress');throw error; }
}
try {
  storage = new PracticeStorage(storage,window.morseMac);
} catch {
  document.body.replaceChildren();
  const notice=document.createElement('p');
  notice.textContent='Morse could not open the learner save. The previous data was retained. Reopen Morse after checking available storage.';
  document.body.append(notice); throw new Error('Learner storage unavailable.');
}
const hadSavedLearner=!!storage.getItem(STORAGE_KEY);
const loaded = loadState(storage, document.cookie, {rememberDevice:!window.morseMac});
storage.owner=loaded.state.activeId;
const returningLearner=loaded.state.profiles.find(p=>p.id===loaded.state.activeId);
if (storage.row().foundation || storage.row().choiceSet) $('intro-share').checked=returningLearner.leaderboard;
let state = loaded.state;
let view = 'practice';
let shack, progressReturn = 'practice';
let publicOperators = new Map();
const views = ['practice','send','journey','lab','shack'];
let playing = false;
let playingKind = '';
let playbackId = 0;
let toastTimer;
let pendingResetId = null;
let freshTarget = null;
let pendingResetScope = null;
let auditionCharacter = '';
let continuous = false;
let nextSignalTimer = null;
let composing = false;
let lessonComposing = false;
let lessonCompositionAccepted = false;
let celebrating = false;
let copySession = null;
let morseTrace = null;
let morseFrame = null;
let viewportWidth = window.innerWidth;
let fullViewportHeight = Math.max(window.innerHeight, window.visualViewport?.height || 0);
let viewportFrame = null;
let guidanceContext = null;
let answerFocus = null;
let answerFocusFrame = null;
let pendingAnswerKey = null;
let deviceSync = null;
const learnerStations = new Map();
let sender = null;
let choicesKey = '';
let acceptedSound = false;
const sharedSoundFields = ['tone','volume','rise','fall','curve'];
const speedFields = ['wpm','farnsworth','linkSpeeds'];
const soundFields = [...speedFields, ...sharedSoundFields];
const speedScope = node => node.closest('[data-speed-scope]')?.dataset.speedScope || 'rx';
let pairingInvitation = /^#pair=([A-Za-z0-9_-]{43})$/.exec(location.hash)?.[1] || null;
let pairingOffer = null;
let pairingDevicesKey = '';
let recoveryBusy = false, recoveryGeneration = 0;
let recoveryPrompt = false, issuedRecovery = null;
let leavingErasedLearner = false;
let identityDirty = false, registeredCall = '';
const accountMarker=()=> 'morse.registration.v1.'+profile().id;
let leaderboardLoading = false;
let leaderboardRefreshDue = false;
let leaderboardUpdated = 0;
const mac = window.morseMac;
const websiteOrigin = mac ? serviceOrigin(mac.syncMode, mac.buildChannel) : location.origin;
let service = {privateSync: !mac, scores: !mac, leaderboard: !mac, callsignPractice:false};
function retiredMacLearner(id = state.activeId) {
  return !!mac && !!newLearnerPrefix && service.onlineReset === onlineReset && !isResetLearner(id,newLearnerPrefix);
}
async function refreshService() {
  if (!mac && !location.origin) return;
  try {
    let next;
    if (mac) {
      next=await mac.exchange('capabilities');
      if (next.status!==200) return;
    } else {
      const response=await fetch('/api/v2/capabilities',{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000)});
      if (!response.ok) return;
      const capabilities=await response.json();
      next={...service,accounts:capabilities.application==='morse' && capabilities.protocol===2 && capabilities.accounts===true,
        callsignPractice:capabilities.application==='morse' && capabilities.protocol===2 && capabilities.callsignPractice===true,
        callsignLink:capabilities.application==='morse' && capabilities.protocol===2 && capabilities.callsignLink===true};
    }
    const newlyAvailable = !service.scores && next.scores || !service.callsignPractice && next.callsignPractice;
    service = next;
    if (retiredMacLearner()) {
      // Keep the old save intact and local until the learner chooses to start over.
      if ($('progress-dialog').open) renderSavedProgress();
    } else if (service.accounts) await accounts.refresh();
    else if (callsignLink && service.callsignLink) await checkCallsignLink();
    if (deviceSync) renderDeviceSync(deviceSync.status);
    if (newlyAvailable) resumeStations();
  } catch { /* Practice and saving continue offline. */ }
  finally {
    if (!linkReady && !(linkWebsite && service.callsignLink)) {
      linkReady=true;
      if (!showCallsignIntro()) showLessonGuidance();
    }
  }
}
if (pairingInvitation) { history.replaceState(null, '', '#practice'); callsignIntroPending = false; }
rememberCallsignIntro();
const dialogOpeners = new WeakMap();
const handledDialogCloses = new WeakMap();
const audio = new MorseAudio();
const rewards = new RewardEffects($('reward-burst'), $('reward-announcement'), document.querySelector('.receiver'));
const profile = () => state.profiles.find(p => p.id === state.activeId) || state.profiles[0];
const levelNumber = settings => isEndless(settings) ? profile().endless.rank : isGrowingCourse(settings) ? settings.courseLevel : settings.level;

function courseByEar(p = profile()) {
  return isGrowingCourse(p.settings) && courseStage(p.settings.courseLevel).byEar === true && !p.round?.focus && !p.round?.byEar;
}

function showsMorse() {
  const p = profile();
  const round = p.round;
  const feedback = round?.visualRevealed || !round?.visualHidden && round?.visualPhase === 'review' && (round.completed || round.attempts > 0) && p.settings.visualSupport !== 'off';
  return (feedback || p.settings.showMorse && !round?.earOnly) && !(p.settings.copyMode === 'head' && playing && playingKind === 'round');
}

function clearMorseTrace() {
  cancelAnimationFrame(morseFrame);
  morseFrame = null;
  morseTrace = null;
  $('morse-symbols').replaceChildren();
  $('morse-placeholder').hidden = false;
  $$('.guidance-pattern > i.is-current').forEach(symbol => symbol.classList.remove('is-current'));
}

function paintMorseTrace() {
  if (!morseTrace) return;
  const elapsed = morseTrace.finished ? Infinity : morseTrace.elapsed();
  let visible = false;
  for (const entry of morseTrace.entries) {
    const started = elapsed >= entry.tone.start;
    entry.element.hidden = !started;
    const sounding = started && elapsed < entry.tone.start + entry.tone.duration;
    entry.element.classList.toggle('is-current', sounding);
    entry.guidanceElement?.classList.toggle('is-current', sounding);
    if (started) { entry.group.hidden = false; visible = true; }
  }
  $('morse-placeholder').hidden = showsMorse() && visible;
}

function fitMorseTrace() {
  if (!morseTrace || !showsMorse()) return;
  const strip = $('morse-symbols'), area = $('live-morse');
  const width = area.clientWidth, height = area.clientHeight;
  if (!width || !height || morseTrace.fittedWidth === width && morseTrace.fittedHeight === height) return;
  // Unsounded marks reserve their places. Fit the complete transmission before
  // revealing its first tone, so neither the trace nor the input moves.
  let low = 1, high = 10;
  for (let i = 0; i < 9; i++) {
    const size = i === 0 ? high : (low + high) / 2;
    strip.style.setProperty('--morse-unit', `${size}px`);
    const fits = strip.scrollWidth <= area.clientWidth && strip.getBoundingClientRect().height <= area.clientHeight;
    if (fits) { low = size; if (size === 10) break; }
    else high = size;
  }
  strip.style.setProperty('--morse-unit', `${low}px`);
  strip.scrollLeft = 0;
  morseTrace.fittedWidth = width;
  morseTrace.fittedHeight = height;
}

function animateMorseTrace() {
  morseFrame = null;
  if (!morseTrace || (!showsMorse() && !morseTrace.guidance) || view !== 'practice') return;
  paintMorseTrace();
  if (!morseTrace.finished && playing) morseFrame = requestAnimationFrame(animateMorseTrace);
}

function renderMorseVisibility() {
  const p = profile(), show = showsMorse();
  $('live-morse').hidden = !show && p.settings.visualSupport !== 'auto' && p.settings.copyMode !== 'head' && !courseByEar(p);
  $('morse-symbols').hidden = !show;
  $('show-morse').checked = show;
  $('show-morse-label').textContent = p.round?.earOnly ? 'Show help' : 'Show Morse';
  $('show-morse').title = p.round?.byEar ? 'Reveal the pattern for this answer. This copy becomes guided practice; your earned letters stay saved.' : p.round?.earOnly ? 'Reveal the pattern for this answer.' : 'Show the sounding dots and dashes';
  $('morse-placeholder').textContent = p.round?.byEar ? playing && playingKind === 'round' ? 'On air · listen…' : p.round?.heard ? 'Your turn · pattern after your answer' : 'By ear · six letters · no time limit' : p.settings.copyMode === 'head' ? playing && playingKind === 'round' ? 'Head-copy · listen first…' : p.round?.heard ? 'Now type the whole group' : 'Head-copy · listen first, then type' : p.round?.visualPhase === 'review' ? 'Listen · pattern after your answer' : p.round?.earOnly ? 'Listening only · help is available' : 'Listen…';
  if (!show) $('morse-placeholder').hidden = false;
  if (show && morseTrace?.round === p.round && !p.round.completed && !p.round.visualUsed) { p.round.visualUsed = true; persist(); }
  if (!show && !morseTrace?.guidance) {
    cancelAnimationFrame(morseFrame);
    morseFrame = null;
  } else if (morseTrace) {
    fitMorseTrace();
    if (morseFrame === null) animateMorseTrace();
  }
}

function startMorseTrace(plan, elapsed) {
  clearMorseTrace();
  const entries = [];
  const groups = [];
  let group;
  let characterIndex = -1;
  const guidance = playingKind === 'guidance' && !!guidanceContext?.repetitions;
  let guidanceSymbols = [];
  let symbolIndex = 0;
  for (const tone of plan.tones) {
    if ((tone.prosignStart ?? tone.characterIndex) !== characterIndex) {
      group = document.createElement('span');
      group.className = `morse-character${plan.text[(tone.prosignStart ?? tone.characterIndex) - 1] === ' ' ? ' word-start' : ''}`;
      group.hidden = true;
      group.dataset.responseIndex = plan.text.slice(0, tone.characterIndex).replaceAll(' ', '').length;
      group.dataset.responseCount = tone.prosign?.length || 1;
      $('morse-symbols').append(group);
      groups.push(group);
      characterIndex = tone.prosignStart ?? tone.characterIndex;
      const card = guidance ? $$('[data-guidance-character]').find(button => button.dataset.guidanceCharacter === (tone.prosign || tone.character)) : null;
      guidanceSymbols = card ? [...card.querySelectorAll('.guidance-pattern > i')] : [];
      symbolIndex = 0;
    }
    const element = document.createElement('span');
    element.className = 'morse-symbol';
    element.dataset.symbol = tone.symbol;
    element.textContent = tone.symbol === '.' ? '·' : '−';
    element.hidden = true;
    group.append(element);
    entries.push({ element, group, tone, guidanceElement: guidanceSymbols[symbolIndex++] });
  }
  morseTrace = { entries, groups, elapsed, guidance, finished: false, round: ['round', 'review'].includes(playingKind) ? profile().round : null };
  renderMorseVisibility();
  renderCopyPace();
}

function finishMorseTrace() {
  cancelAnimationFrame(morseFrame);
  morseFrame = null;
  if (morseTrace) { morseTrace.finished = true; paintMorseTrace(); }
}

function cancelAnswerFocus() {
  answerFocus = null;
  pendingAnswerKey = null;
  cancelAnimationFrame(answerFocusFrame);
  answerFocusFrame = null;
}

function focusCardOpen() {
  return !!guidanceContext?.focus && !!guidanceContext.started && $('guidance-dialog').open;
}

function blockingPracticeDialog() {
  return $$('dialog').some(dialog => dialog.open && !(dialog === $('guidance-dialog') && focusCardOpen()));
}

function focusAnswer({ select = false, fromDialog = null } = {}) {
  if (view !== 'practice' || document.hidden || blockingPracticeDialog() || !profile().round) return;
  if (profile().round.answerRevealed) {
    cancelAnswerFocus();
    $('revealed-continue').focus({preventScroll:true});
    return;
  }
  if (!answerFocus || answerFocus.learnerId !== profile().id || fromDialog) {
    answerFocus = { learnerId: profile().id, fromDialog, opener: dialogOpeners.get(fromDialog) };
  }
  const input = $('answer');
  if (document.activeElement !== input) input.focus({ preventScroll: true });
  if (select && input.value) input.setSelectionRange(0, input.value.length);
  queueAnswerFocus();
}

function queueAnswerFocus() {
  if (!answerFocus || answerFocusFrame !== null) return;
  answerFocusFrame = requestAnimationFrame(() => {
    answerFocusFrame = null;
    settleAnswerFocus();
  });
}

function canReturnAnswerFocus(active = document.activeElement) {
  return !!answerFocus && ([document.body, document.documentElement, $('answer'), $('play-signal'), answerFocus.opener].includes(active) ||
    !!answerFocus.fromDialog?.contains(active));
}

function settleAnswerFocus() {
  if (!answerFocus) return;
  if (view !== 'practice' || profile().id !== answerFocus.learnerId || !profile().round || blockingPracticeDialog()) {
    cancelAnswerFocus();
    return;
  }
  if (document.hidden || !document.hasFocus()) return;
  if (!canReturnAnswerFocus()) {
    cancelAnswerFocus();
    return;
  }
  const input = $('answer');
  if (document.activeElement !== input) input.focus({ preventScroll: true });
  // Retry only while the browser refuses focus, with one pending frame. Once
  // focused, events maintain ownership across typing and automatic new rounds.
  // Explicit navigation or another control cancels ownership immediately.
  if (document.activeElement !== input) queueAnswerFocus();
}

function closeNativeDialog(dialog) {
  if (!dialog.open) return;
  handledDialogCloses.set(dialog, (handledDialogCloses.get(dialog) || 0) + 1);
  dialog.close();
}

function finishDialog(dialog, { returnToPractice = true } = {}) {
  if (dialog.id === 'callsign-intro-dialog') {
    if (callsignIntroBusy) return;
    if (service.accounts) {
      accounts.cancel();
      try { storage.setItem(accountMarker(),registeredCall?'linked':'guest'); } catch {}
    }
    if (linkIntro && !callsignLink.local.done) {
      void callsignLink.skip().catch(()=>{});
    }
    callsignIntroPending = false;
    linkIntro = false;
    rememberCallsignIntro();
  }
  if (dialog.id === 'guidance-dialog') {
    if (guidanceContext?.focus && profile().focus?.active) returnToCourse({ fromDialog: dialog });
    else finishLessonGuidance();
    return;
  }
  if (dialog.id === 'progress-dialog') { accounts.cancel(); cancelProgressReset(); }
  stopPlayback();
  closeNativeDialog(dialog);
  if (callsignLink) renderCallsignNotice();
  if (returnToPractice && view === 'send') sender?.focusKey();
  if (returnToPractice && !showLessonGuidance()) focusAnswer({ select: profile().round?.completed, fromDialog: dialog });
}

function writeAnswerKey(key, start = $('answer').selectionStart, end = $('answer').selectionEnd) {
  const input = $('answer');
  start ??= input.value.length;
  end ??= start;
  const printable = key.length === 1;
  const insertion = printable ? key.slice(0, Math.max(0, input.maxLength - input.value.length + end - start)) : '';
  if (printable && !insertion) return;
  if (!printable && start === end) {
    if (key === 'Backspace') start = Math.max(0, start - 1);
    else end = Math.min(input.value.length, end + 1);
  }
  input.setRangeText(insertion, start, end, 'end');
  input.dispatchEvent(new InputEvent('input', { bubbles: true, data: insertion || null, inputType: printable ? 'insertText' : key === 'Backspace' ? 'deleteContentBackward' : 'deleteContentForward' }));
}

function updateKeyboardLayout() {
  viewportFrame = null;
  const viewport = window.visualViewport;
  const height = viewport?.height || window.innerHeight;
  const width = viewport?.width || window.innerWidth;
  const top = viewport?.offsetTop || 0, left = viewport?.offsetLeft || 0;
  if (Math.abs(window.innerWidth - viewportWidth) > 40) {
    viewportWidth = window.innerWidth;
    fullViewportHeight = Math.max(window.innerHeight, height);
  } else fullViewportHeight = Math.max(fullViewportHeight, window.innerHeight, height);
  const mobile = window.innerWidth <= 760 && (!viewport || viewport.scale < 1.15);
  const typing = [$('answer'), $('guidance-answer')].includes(document.activeElement);
  const keyboard = view === 'practice' && (typing || document.body.classList.contains('practice-keyboard')) && mobile &&
    (fullViewportHeight - height > 120 || height < 460);
  const style = document.documentElement.style;
  for (const [name, value] of Object.entries({ height, width, top, left, middle: top + height / 2, center: left + width / 2 })) {
    style.setProperty(`--visual-${name}`, `${value}px`);
  }
  document.body.classList.toggle('mobile-viewport', mobile);
  document.body.classList.toggle('short-viewport', height <= 460);
  document.body.classList.toggle('practice-keyboard', keyboard);
  fitMorseTrace();
}

function queueKeyboardLayout() {
  if (viewportFrame === null) viewportFrame = requestAnimationFrame(updateKeyboardLayout);
}

function scheduleNextSignal() {
  clearTimeout(nextSignalTimer);
  const learner = profile();
  const round = learner.round;
  nextSignalTimer = setTimeout(() => {
    nextSignalTimer = null;
    if (!continuous || document.hidden || view !== 'practice' || blockingPracticeDialog() ||
        profile().id !== learner.id || profile().round !== round) return;
    nextRound();
  }, 900);
}

function checkTypedAnswer() {
  const round = profile().round;
  if (playing || view !== 'practice' || document.hidden || blockingPracticeDialog() ||
      !round?.heard || round.completed) return;
  if (normalizeText($('answer').value) === round.target) checkAnswer();
}

function announce(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4500);
}

function completeListening(p, options) {
  const result=finishRound(p,options);
  if (result) storage.result(p,'listen',result.awarded,p.stats.rounds.at(-1).id);
  return result;
}

function persist() {
  if (leavingErasedLearner) return false;
  const before = storage.committed;
  const success = saveState(storage, state, cookie => { document.cookie = cookie; }, location.protocol === 'https:');
  updateShackTab();
  if (!success) {
    $('saved-status').textContent = 'Progress could not be saved';
    $('storage-warning').textContent = 'Local storage is unavailable or full. Keep this window open and free up space before leaving.';
    $('storage-warning').hidden = false;
    if (deviceSync) renderSyncIndicator(deviceSync.status);
  }
  if (success) deviceSync?.changed(before !== storage.committed);
  return success;
}

function ensureRound(previous = '', learner = profile()) {
  const p = learner;
  p.focus = sanitizeFocus(p.focus, p.settings);
  p.listening = sanitizeListening(p.listening, p.settings);
  if (p.focus.active && p.listening.active) leaveListening(p);
  if (p.round?.focus && !p.focus.active) p.round = null;
  if (p.round?.byEar && p.round.byEar !== p.listening.active?.id) p.round = null;
  if (!p.round || p.round.key !== practiceKey(p.settings)) {
    if (p.focus.active && !focusPhase(p.focus.active)) endFocus(p);
    const checkpoint = activeListening(p);
    if (checkpoint && (checkpoint.passed || checkpoint.misses >= 2)) leaveListening(p);
    const listening = activeListening(p);
    if (isEndless(p.settings) && p.endless.finished) nextRadioStep(p.endless);
    prepareListeningReplay(p);
    const mastery = masteryFor(p);
    const introduction = !p.rxReplay && !p.focus.active && !listening && !(isGrowingCourse(p.settings) && courseStage(p.settings.courseLevel).audioCourse) && (p.settings.level === 1 || isGrowingCourse(p.settings) && courseStage(p.settings.courseLevel).newSound) && courseFocus(p.settings) && !mastery.total;
    startRound(p, listening ? listeningPrompt(p, previous) : p.focus.active ? focusPrompt(p.focus.active, previous) : isEndless(p.settings) ? radioMission(p.endless).text : introduction ? courseFocus(p.settings) : randomPrompt(p.settings, p.stats.characters, previous, Math.random, mastery.targetSound, { review: p.review }), { focus: !!p.focus.active, byEar: !!listening });
    if (introduction) Object.assign(p.round, { introduction: true, assisted: true });
  }
}

function nextStepCopy(step) {
  if (step?.track === 'endless') return 'Final lesson complete · endless radio is next';
  if (!step && isGrowingCourse(profile().settings) && profile().settings.courseLevel === COURSE_LEVELS && !profile().endless.unlocked)
    return 'Finish level 400 to unlock endless radio.';
  if (listeningComesNext(step)) return `Up next: By ear · six letters, then level ${step.courseLevel}`;
  return step?.addedCharacter ? `Next character: ${step.addedCharacter}` : step ? `Up next: level ${step.courseLevel ?? step.level} · ${step.courseLevel ? courseStage(step.courseLevel).label.toLowerCase() : `${step.level} characters`}` : 'Practice complete.';
}

function listeningComesNext(step) {
  const p = profile();
  const checkpoint = listeningCheckpoint(p.settings.courseLevel);
  const id = `${p.settings.copyMode}:${checkpoint?.maintenance ? `ear:${p.settings.courseLevel}` : legacyCourseLevel(p.settings.courseLevel)}`;
  return !!step && step.track !== 'endless' && (checkpoint?.maintenance || !courseStage(step.courseLevel).audioCourse && p.settings.visualSupport === 'auto') && isGrowingCourse(p.settings) && checkpoint &&
    !p.listening.cooldown && !p.listening.records[id]?.passed;
}

function nextGuidanceCharacter(context = guidanceContext) {
  if (!context?.repetitions) return '';
  return context.recovery ? recoveryCharacter(context.round) : context.characters.find(c => guidanceListenCount(profile(), c, context.key) < context.repetitions) || '';
}

function rememberCallsignIntro() {
  try { storage.setItem(CALLSIGN_INTRO_KEY, callsignIntroPending ? 'pending' : 'done'); } catch { /* The primary save reports unavailable storage. */ }
}

function showCallsignIntro() {
  if (!linkReady || !callsignIntroPending || document.hidden || $$('dialog').some(dialog => dialog.open)) return false;
  openDialog('callsign-intro-dialog');
  $('intro-callsign').focus({ preventScroll: true });
  return true;
}

function showLessonGuidance({ reference = false } = {}) {
  if (!linkReady && !reference) return true;
  if (view !== 'practice' || document.hidden || $$('dialog').some(dialog => dialog.open)) return false;
  if (!reference && showCallsignIntro()) return true;
  const learner = profile();
  if (!reference && learner.listening?.active) return false;
  if (!reference && !learner.round) return false;
  const missed = !reference && !learner.focus?.active && recoveryCharacter(learner.round);
  const focused = learner.focus?.active;
  const refresher = reference && activeListening(learner)?.maintenance ? activeListening(learner) : null;
  const detail = refresher ? {
    key: guidanceKey(learner.settings), reference: true, first: false, repetitions: 0,
    title: refresher.label, copy: 'Tap a sound to hear it. These sounds were introduced earlier in the course.',
    instruction: '', characters: [], examples: refresher.pool.map(text => ({ text, meaning: PROSIGNS[text]?.meaning || `Morse character ${text}` })), button: 'Back to practice',
  } : missed ? {
    recovery: true, round: learner.round, recoveryState: learner.round.recovery,
    key: guidanceKey(learner.settings), first: false, reference: false,
    repetitions: GUIDANCE_LISTENS, characters: [missed],
    title: `Review ${missed}`, copy: 'Look at the letter and listen to the sound.',
    instruction: 'Press the letter three times. Listen each time, then practice resumes.',
  } : focused ? {
    focus: true, key: guidanceKey(learner.settings), first: false, reference, repetitions: 0,
    characters: [...focused.sounds], level: learner.settings.courseLevel,
    title: `Focus on ${[...focused.sounds].join(' & ')}`,
    copy: `Practice these characters, then return to level ${learner.settings.courseLevel}.`,
    instruction: `Two correct singles per sound${focused.maxLength >= 2 ? ', then two clean pairs' : ''}${focused.maxLength >= 3 ? ' and two clean triples' : ''}. Accuracy finishes this level; there is no time limit. Course progress is saved. Esc skips.`,
    button: reference ? 'Back to practice' : 'Start focus level',
  } : lessonGuidance(learner, { reference });
  if (!detail) return false;
  if (detail.repetitions && !detail.recovery && detail.characters.every(c => guidanceListenCount(learner, c, detail.key) >= detail.repetitions)) {
    acknowledgeGuidance(learner, detail.key);
    persist();
    return false;
  }
  stopPlayback();
  const assistedReference = reference && learner.round?.plays && !learner.round.completed;
  if (assistedReference) markAssisted();
  cancelAnswerFocus();
  dialogOpeners.set($('guidance-dialog'), document.activeElement);
  guidanceContext = { learnerId: learner.id, ...detail };
  $('guidance-copy').hidden = false;
  $('guidance-dialog').dataset.reference = String(reference);
  $('guidance-dialog').classList.toggle('is-welcome', detail.first);
  $('guidance-dialog').classList.toggle('is-rehearsal', !!detail.repetitions);
  $('guidance-dialog').classList.toggle('is-recovery', !!detail.recovery);
  $('guidance-dialog').classList.toggle('is-focus', !!detail.focus);
  const celebrateStep = !detail.first && !reference && !detail.focus && !detail.recovery && !isEndless(learner.settings);
  $('guidance-dialog').classList.toggle('is-level-up', celebrateStep);
  $('guidance-eyebrow').textContent = detail.focus ? 'FOCUS PRACTICE' : detail.recovery ? 'CHARACTER REVIEW' : reference ? 'LEARN THE SOUND' : detail.first ? 'GETTING STARTED' : `LEVEL ${detail.level} · WHAT’S NEW`;
  if (celebrateStep) {
    const sparkle = document.createElement('span');
    sparkle.className = 'lesson-spark';
    sparkle.setAttribute('aria-hidden', 'true');
    sparkle.innerHTML = icon('spark');
    for (let i = 0; i < 12; i++) {
      const particle = document.createElement('i');
      const angle = i * Math.PI * 2 / 12, distance = 18 + i % 3 * 8;
      particle.style.setProperty('--spark-x', `${Math.cos(angle) * distance}px`);
      particle.style.setProperty('--spark-y', `${Math.sin(angle) * distance}px`);
      particle.style.setProperty('--spark-turn', `${i * 37}deg`);
      particle.style.setProperty('--spark-delay', `${i % 3 * 30}ms`);
      sparkle.append(particle);
    }
    $('guidance-eyebrow').prepend(sparkle);
  }
  $('guidance-title').textContent = detail.title;
  $('guidance-copy').textContent = detail.copy;
  if (detail.repetitions) {
    const cue = document.createElement('span');
    cue.className = 'guidance-cue';
    cue.setAttribute('aria-hidden', 'true');
    cue.innerHTML = `${icon('eye')}${icon('arrow', true)}${icon('headphones')}`;
    $('guidance-copy').prepend(cue);
  }
  $('guidance-instruction').textContent = (detail.repetitions ? detail.characters.some(c => c.length > 1) ? 'Type the shown letters three times. Listen each time, then practice resumes.' : detail.characters.every(c => /^[A-Z]$/.test(c)) ? 'Press the letter three times. Listen each time, then practice resumes.' : 'Type the shown character three times. Listen each time, then practice resumes.' : detail.instruction) + (assistedReference ? ' This round is for learning; it won’t count toward mastery.' : '');
  $('guidance-instruction').hidden = !$('guidance-instruction').textContent;
  renderGuidanceCharacters();
  $('guidance-characters').tabIndex = detail.repetitions ? 0 : -1;
  $('guidance-examples').innerHTML = !detail.repetitions ? (detail.examples || []).map(entry => `<button type="button" class="guidance-example" data-course-example="${escape(entry.text)}" aria-label="Listen to ${escape(entry.text)}: ${escape(entry.meaning)}"><strong>${escape(entry.text)}</strong><span>${escape(entry.meaning)}</span>${icon('volume', true)}</button>`).join('') : '';
  $('guidance-examples').hidden = !$('guidance-examples').children.length;
  $('guidance-characters').hidden = !detail.characters.length;
  $('guidance-basics').hidden = !!detail.focus || !detail.characters.length;
  $('guidance-close').hidden = !reference && !detail.recovery && !detail.focus;
  $('guidance-close').setAttribute('aria-label', detail.focus ? 'Skip focus exercise and return to course' : detail.recovery ? 'Pause sound practice' : 'Close lesson letters');
  $('guidance-skip').hidden = !detail.first;
  $('guidance-continue').hidden = !!detail.repetitions;
  $('guidance-typing').hidden = !detail.repetitions;
  $('guidance-answer').value = '';
  lessonComposing = false;
  lessonCompositionAccepted = false;
  renderGuidanceProgress();
  clearTimeout(toastTimer);
  $('toast').hidden = true;
  $('guidance-dialog').showModal();
  if (detail.focus && focused.acknowledged && !reference) { startFocusPractice({ play: false }); return true; }
  $(detail.repetitions ? 'guidance-answer' : 'guidance-continue').focus({ preventScroll: true });
  return true;
}

function startFocusPractice({ play = true } = {}) {
  const context = guidanceContext, p = profile();
  if (!context?.focus || !p.focus?.active || context.learnerId !== p.id || context.key !== guidanceKey(p.settings)) return;
  context.started = true;
  p.focus.active.acknowledged = true;
  // Keep the same input, audio clock and progress elements throughout practice.
  // Only their home changes; no second scoring path or replacement textbox.
  $('focus-practice').append($('practice-workspace'));
  $('focus-footer').append($('return-course'));
  $('focus-practice').hidden = false;
  $('focus-footer').hidden = false;
  $('guidance-dialog').classList.add('is-focus-practicing');
  for (const id of ['guidance-copy', 'guidance-characters', 'guidance-instruction', 'guidance-audio-status', 'guidance-continue']) $(id).hidden = true;
  $('guidance-dialog').setAttribute('aria-describedby', 'focus-footer');
  // Older saves may have paused a separate sound-recovery card in this detour.
  // The inline accuracy exercise itself supplies the repeated listening now.
  if (p.round?.focus) p.round.recovery = null;
  persist(); renderPractice(); focusAnswer(); queueKeyboardLayout();
  if (play) {
    if (p.round?.completed) nextRound();
    else playRound();
  }
}

function restorePracticeWorkspace() {
  const workspace = $('practice-workspace');
  if (workspace.parentElement === $('focus-practice')) $('rx-level-row').after(workspace);
  if ($('return-course').parentElement === $('focus-footer')) $('choose-lesson').before($('return-course'));
  $('focus-practice').hidden = true;
  $('focus-footer').hidden = true;
  $('guidance-dialog').classList.remove('is-focus-practicing');
  $('guidance-dialog').setAttribute('aria-describedby', 'guidance-copy guidance-instruction');
}

function renderGuidanceCharacters() {
  const context = guidanceContext;
  const characters = context.repetitions ? [nextGuidanceCharacter(context)].filter(Boolean) : context.characters;
  $('guidance-characters').innerHTML = characters.map(character => {
    const pattern = patternFor(character);
    const spoken = [...pattern].map(symbol => symbol === '.' ? 'short' : 'long').join(' · ');
    const element = context.repetitions ? 'div' : 'button';
    return `<${element} ${context.repetitions ? 'role="img"' : 'type="button"'} class="guidance-character" data-guidance-character="${escape(character)}" data-prosign="${!!PROSIGNS[character]}" aria-label="${context.repetitions ? 'Sound' : 'Listen to'} ${escape(character)}: ${spoken}"><strong>${escape(character.length > 1 ? `<${character}>` : character)}</strong>${PROSIGNS[character] ? `<span class="guidance-definition">${escape(PROSIGNS[character].meaning)}</span>` : ''}<span class="guidance-pattern" aria-hidden="true">${[...pattern].map(symbol => `<i data-symbol="${symbol}"></i>`).join('')}</span><small>${spoken}</small><span class="guidance-listen">${icon('volume', true)} Listen</span></${element}>`;
  }).join('');
}

function renderGuidanceProgress() {
  const context = guidanceContext;
  if (!context || context.started) return;
  const previewed = profile().guidance.previewed || '';
  const count = character => context.recovery ? context.recoveryState.counts[character] || 0 : guidanceListenCount(profile(), character, context.key);
  const remaining = context.characters.filter(character => context.repetitions ? count(character) < context.repetitions : !previewed.includes(character));
  const sounding = playing && playingKind === 'guidance';
  $$('[data-guidance-character]').forEach(button => {
    const character = button.dataset.guidanceCharacter;
    button.classList.toggle('is-heard', context.repetitions ? count(character) >= context.repetitions : previewed.includes(character));
    if (context.repetitions) button.querySelector('.guidance-listen').innerHTML = `${icon('volume', true)} Listen · ${count(character)}/${context.repetitions}`;
  });
  $('guidance-audio-status').hidden = !context.characters.length;
  const next = remaining[0] || context.characters.at(-1);
  if (context.repetitions) {
    $('guidance-answer-label').textContent = `${next.length > 1 ? 'Type' : 'Press'} ${next} three times`;
    $('guidance-answer').inputMode = /^\d$/.test(next) ? 'numeric' : 'text';
    $('guidance-answer').placeholder = `Type ${next}`;
    $('guidance-typing').setAttribute('aria-busy', String(sounding));
    $('guidance-audio-status').textContent = `${next} · ${count(next)}/${context.repetitions} listens · ${sounding ? 'Listening…' : `Press ${next}`}`;
    return;
  }
  $('guidance-audio-status').textContent = sounding ? `Playing ${auditionCharacter}` : context.first ? `${context.characters.length - remaining.length} of ${context.characters.length} sounds heard` : '';
  $('guidance-button-label').textContent = context.first && remaining.length ? sounding ? `Playing ${auditionCharacter}…` : `Listen to ${remaining[0]}` : context.button;
  $('guidance-continue').setAttribute('aria-disabled', String(context.first && !!remaining.length && sounding));
}

function continueLessonGuidance() {
  const context = guidanceContext;
  if (!context || context.repetitions) return;
  if (context.focus) { if (!context.started) startFocusPractice(); return; }
  if (context.first) {
    const character = context.characters.find(c => !(profile().guidance.previewed || '').includes(c));
    if (character) {
      if (!playing) playSound(character, { ...profile().settings }, 'guidance', character);
      return;
    }
  }
  finishLessonGuidance({ play: !context.reference });
}

function finishLessonGuidance({ play = false } = {}) {
  if (!guidanceContext) return;
  const context = guidanceContext;
  guidanceContext = null;
  const matches = profile().id === context.learnerId && guidanceKey(profile().settings) === context.key;
  if (matches && context.focus && profile().focus?.active) profile().focus.active.acknowledged = true;
  if (matches && !context.focus && !context.reference && !context.recovery) acknowledgeGuidance(profile(), context.key);
  stopPlayback();
  restorePracticeWorkspace();
  closeNativeDialog($('guidance-dialog'));
  $('guidance-dialog').classList.remove('is-level-up');
  $('guidance-eyebrow').querySelector('.lesson-spark')?.remove();
  $('guidance-characters').replaceChildren();
  $('guidance-answer').value = '';
  lessonComposing = false;
  lessonCompositionAccepted = false;
  if (matches) persist();
  if (matches) focusAnswer({ fromDialog: $('guidance-dialog') });
  // Keep focus and audio activation in the Enter/tap handler for phone keyboards.
  if (play && matches && view === 'practice' && !document.hidden && profile().round) playRound();
}

function typeLessonLetter(event) {
  const input = $('guidance-answer');
  const character = normalizeText(input.value);
  const context = guidanceContext;
  const expected = nextGuidanceCharacter(context);
  if (expected.length > 1 && expected.startsWith(character) && character !== expected) return;
  input.value = '';
  if (!context?.repetitions || context.learnerId !== profile().id || context.key !== guidanceKey(profile().settings)) return;
  if (context.recovery && (context.round !== profile().round || context.recoveryState !== profile().round?.recovery)) return;
  // Some phone keyboards deliver a final input after compositionend. A sound
  // already started by that composition must not be played a second time.
  if (lessonCompositionAccepted) return;
  if (character !== nextGuidanceCharacter(context)) return;
  if (lessonComposing || event.isComposing) lessonCompositionAccepted = true;
  if (playing) return;
  playSound(character, { ...profile().settings }, 'guidance', character);
}

function characterChips(characters) {
  return [...characters].map(c => `<button type="button" class="character-chip${auditionCharacter === c ? ' is-auditioning' : ''}" data-character="${escape(c)}" aria-label="Listen to ${escape(c)}"><strong>${escape(c)}</strong><small>${patternFor(c).replaceAll('.', '·').replaceAll('-', '−')}</small></button>`).join('');
}

function canOpenShack() {
  return shackUnlocked(storage.scoreTotal(profile()));
}
const shackAccess = new Map();
let pendingShackIntro;
function showShackIntro() {
  const p=profile();
  if (!pendingShackIntro || pendingShackIntro!==p.id || !canOpenShack() || p.shackIntroSeen ||
      document.hidden || document.querySelector('dialog[open]')) return;
  pendingShackIntro=null;
  p.shackIntroSeen=true;
  openDialog('shack-unlocked');
  persist();
}
$('explore-shack').addEventListener('click',()=>{
  finishDialog($('shack-unlocked'),{returnToPractice:false});
  changeView('shack');
});
function updateShackTab() {
  const label = $('practice-xp');
  label.textContent = governingXP(profile()).toLocaleString() + ' coins';
  const p=profile(), unlocked=canOpenShack();
  $('nav-shack').hidden = !unlocked;
  if (unlocked && shackAccess.get(p.id)===false && !p.shackIntroSeen) {
    pendingShackIntro=p.id;
    queueMicrotask(showShackIntro);
  }
  shackAccess.set(p.id,unlocked);
}
// A modal makes controls outside it inert. Keep the same escape button reachable
// if a briefing or a course dialog opens while the screen is black.
function placeThemeButton() {
  const button = $('theme-toggle');
  const home = $('practice-xp').parentElement;
  const modal = state.theme === 'black' && (document.activeElement?.closest('dialog[open]') || $$('dialog[open]').at(-1));
  const parent = modal || home;
  if (button.parentElement !== parent) parent.insertBefore(button, modal ? null : $('practice-xp'));
}
function renderHeader() {
  updateShackTab();
  document.documentElement.dataset.theme = state.theme;
  document.body.dataset.activeView = view;
  placeThemeButton();
  const nextTheme = {dark:'darker', darker:'black', black:'dark'}[state.theme];
  $('theme-toggle').innerHTML = icon(nextTheme === 'dark' ? 'sun' : 'moon');
  $('theme-toggle').setAttribute('aria-label', 'Switch to ' + nextTheme + ' theme');
  document.querySelector('meta[name="theme-color"]').content = {dark:'#101918', darker:'#080e0d', black:'#000000'}[state.theme];
  $$('[data-view]').forEach(button => {
    if (button.closest('.main-nav')) {
      if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
  });
  for (const name of views) $(`view-${name}`).hidden = name !== view;
  queueKeyboardLayout();
}

function renderControls() {
  const p = profile(), settings = { ...p.settings, recallSeconds:responseGoal(p) };
  const speeds = { rx:settings, tx:practiceSpeeds(settings,'tx'), shack:practiceSpeeds(settings,'shack') };
  const dialValue = (node, key) => speedFields.includes(key) ? speeds[speedScope(node)][key] : settings[key];
  const stage = isGrowingCourse(settings) ? courseStage(settings.courseLevel) : null;
  $('lab-course').min = stage?.audioAlphabet ? '2' : '4';
  $$('[data-setting]').forEach(control => {
    const key = control.dataset.setting;
    if (control.closest('.rotary')?.hasAttribute('data-dragging')) return;
    if (key === 'linkSpeeds') {
      const linked = dialValue(control,key);
      control.setAttribute('aria-pressed', String(linked));
      control.title = linked ? 'Unlink speeds' : 'Link speeds';
      control.querySelector('use').setAttribute('href', linked ? '#i-link' : '#i-unlink');
      return;
    }
    if (key === 'farnsworth') control.min = dialValue(control,'linkSpeeds') ? '5' : '1';
    if (key === 'kochCount') control.max = KOCH.length;
    if (control.type === 'checkbox') control.checked = settings[key];
    else if (document.activeElement !== control || control.type === 'range') control.value = dialValue(control,key);
    if (control.type === 'range') {
      paintRotary(control);
      control.setAttribute('aria-valuetext', `${control.value}${['wpm', 'sendWpm', 'farnsworth'].includes(key) ? ' words per minute' : key === 'tone' ? ' hertz' : ['rise', 'fall'].includes(key) ? ' milliseconds' : key === 'volume' ? ' percent' : key === 'recallSeconds' ? ' seconds per character' : ''}`);
    }
  });
  $$('[data-value]').forEach(output => { output.textContent = dialValue(output,output.dataset.value); });
  $('send-speed-hint').textContent = speeds.tx.linkSpeeds
    ? 'Both dials move together. Unlink them for longer gaps between letters and words.'
    : speeds.tx.farnsworth > speeds.tx.wpm
    ? `Standard spacing at ${speeds.tx.wpm} WPM is in use. Your spacing setting is ${speeds.tx.farnsworth} WPM.`
    : 'Lower the spacing speed for longer gaps between letters and words.';
  $('summary-wpm').textContent = `${settings.wpm} WPM`;
  $('summary-farnsworth').textContent = settings.farnsworth >= settings.wpm ? 'Standard spacing' : `${settings.farnsworth} Farnsworth`;
  $('summary-tone').textContent = `${settings.tone} Hz`;
  const activity = isEndless(settings) ? 'endless' : isGrowingCourse(settings) ? 'guided' : settings.lesson === 'koch' ? 'koch' : 'custom';
  const picker = $('listen-activity');
  picker.value = activity;
  picker.querySelector('[value="endless"]').disabled = !profile().endless.unlocked;
  $('lesson-name').textContent = picker.selectedOptions[0].textContent;
  $('activity-alphabet').hidden = activity !== 'custom';
  $('lab-lesson').querySelector('[value="starter"]').hidden = settings.lesson !== 'starter';
  $('activity-format').hidden = activity !== 'custom' && activity !== 'koch';
  $('course-control').hidden = settings.lesson !== 'starter' || activity === 'endless' || stage?.audioCourse && !stage.audioAlphabet;
  $('course-plan').textContent = activity === 'guided' ? 'Start at any level, or adjust the number of course letters.' : 'Use the characters from your current course level.';
  $('course-level-control').hidden = activity !== 'guided';
  const level = $('rx-level');
  const source = activity === 'guided' ? $('lab-course-level') : $('lab-level');
  $('rx-level-row').hidden = activity === 'endless';
  if (level.dataset.source !== source.id) {
    level.replaceChildren(...Array.from(source.options, option => option.cloneNode(true)));
    level.dataset.source = source.id;
    level.labels[0].textContent = activity === 'guided' ? 'Course level' : 'Answer length';
  }
  level.value = String(activity === 'guided' ? settings.courseLevel : settings.level);
  $('free-level-control').hidden = activity === 'guided' || activity === 'endless';
  $('endless-lock').hidden = profile().endless.unlocked;
  $('koch-control').hidden = settings.lesson !== 'koch';
  $('custom-control').hidden = settings.lesson !== 'custom';
  $('lesson-detail').textContent = isEndless(settings) ? 'Five messages per simulated contact. Correct copies earn Paragon coins.' : LESSONS.find(lesson => lesson.id === settings.lesson).detail;
  const sounds = [...alphabetFor(settings), ...(isGrowingCourse(settings) || isEndless(settings) ? courseStage(settings.courseLevel).prosigns || [] : [])];
  $('lesson-characters').innerHTML = characterChips(sounds);
  $('hint-characters').innerHTML = characterChips(sounds);
  $('lab-content').querySelector('option[value="groups"]').textContent = isEndless(settings) ? 'Radio exchanges' : isGrowingCourse(settings) && settings.courseLevel >= 94 ? 'Course exercises' : 'Random groups';
  const candidates = candidatesFor(settings);
  $('lesson-availability').textContent = candidates && !candidates.length ? emptyCopy() : candidates ? `${candidates.length} matching ${settings.content === 'words' ? 'word' : 'signal'}${candidates.length === 1 ? '' : 's'} in this mix.` : '';
  $$('[data-envelope]').forEach(button => {
    const ms = { crisp: 2, balanced: 5, soft: 10 }[button.dataset.envelope];
    button.setAttribute('aria-pressed', String(settings.rise === ms && settings.fall === ms && settings.curve === 'smooth'));
  });
  const duration = 1.2 / speeds[speedScope($('global-wpm'))].wpm;
  const points = Array.from({ length: 161 }, (_, i) => {
    const x = 20 + i / 160 * 380;
    const y = 125 - envelopeAt(i / 160 * duration, duration, settings.rise, settings.fall, settings.curve) * 100;
    return `${i === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');
  $('envelope-line').setAttribute('d', points);
  $('envelope-fill').setAttribute('d', `${points} L400,125 L20,125 Z`);
}

function emptyCopy() {
  const settings = profile().settings;
  if (settings.content === 'callsigns') return `No ${settings.level}-character callsigns match this alphabet. Try Letters + numbers and level 4 or 5, or choose Random groups.`;
  if (settings.content === 'phrases') return `No ${settings.level}-character phrases match this alphabet. Try The alphabet and level 7 or 8, or choose Random groups.`;
  return `No ${settings.level}-letter words match this alphabet. Try The alphabet, another length, or Random groups.`;
}

function renderAudioState() {
  const practicePlaying = playing && ['round', 'celebration', 'review'].includes(playingKind);
  $('receiver-stage').classList.toggle('is-playing', practicePlaying);
  $('receiver-stage').classList.toggle('is-celebrating', celebrating);
  const round = profile().round;
  const salute = saluteForId(round?.saluteId, profile().settings);
  $('audio-status').innerHTML = `<span class="live-dot"></span> ${celebrating ? `Completion signal · ${escape(salute.label)}` : playingKind === 'review' ? 'Review the sound with the pattern' : playing && playingKind === 'round' ? round?.introduction ? `New character: ${round.target}` : 'Signal on air' : round?.completed ? 'Copy complete' : round?.heard ? 'Your turn to copy' : round?.introduction ? `New character: ${round.target}` : 'Press Play to listen'}`;
  $('mastery-celebration').hidden = !celebrating;
  $('celebration-title').textContent = round?.byEarComplete ? 'Copied by ear' : round?.focusComplete ? 'Focus level complete' : isEndless(profile().settings) ? `Paragon ${profile().endless.rank}` : `Level ${levelNumber(profile().settings)} mastered`;
  $('celebration-code').textContent = salute.label;
  $('celebration-meaning').textContent = salute.meaning;
  $('celebration-next').textContent = round?.byEarComplete || round?.focusComplete ? `Back to level ${profile().settings.courseLevel}` : nextStepCopy(nextPracticeStep(profile()));
  document.querySelector('.signal-center use').setAttribute('href', celebrating ? '#i-spark' : '#i-headphones');
  const play = $('play-signal');
  const stopping = practicePlaying || nextSignalTimer !== null;
  const label = stopping ? 'Pause practice' : round?.completed ? 'Continue practice' : round?.plays ? 'Replay signal' : 'Play signal';
  const shortLabel = stopping ? 'Pause' : round?.completed ? 'Continue' : round?.plays ? 'Replay' : 'Play';
  const shortcut = stopping ? profile().focus?.active ? '' : 'Esc' : 'Enter';
  play.innerHTML = `${icon(stopping ? 'stop' : round?.plays && !round.completed ? 'repeat' : 'play')}<span class="replay-copy"><span class="replay-label">${label}</span><span class="replay-label-short">${shortLabel}</span>${shortcut ? `<kbd class="replay-shortcut" aria-hidden="true">${shortcut}</kbd>` : ''}</span>`;
  play.setAttribute('aria-label', label);
  if (shortcut) play.setAttribute('aria-keyshortcuts', stopping ? 'Escape' : 'Enter');
  else play.removeAttribute('aria-keyshortcuts');
  play.disabled = !round;
  $('lab-test').innerHTML = `${icon(playing && playingKind === 'preview' ? 'stop' : 'play')}${playing && playingKind === 'preview' ? 'Stop preview' : 'Preview “PARIS”'}`;
  $('preview-status').textContent = playing && playingKind === 'preview' ? 'On air…' : '';
  renderMorseVisibility();
  $$('[data-character]').forEach(button => button.classList.toggle('is-auditioning', playing && button.dataset.character === auditionCharacter));
  $$('[data-guidance-character]').forEach(button => button.classList.toggle('is-auditioning', playing && playingKind === 'guidance' && button.dataset.guidanceCharacter === auditionCharacter));
  $$('[data-course-example]').forEach(button => button.classList.toggle('is-auditioning', playing && playingKind === 'example' && button.dataset.courseExample === auditionCharacter));
  renderGuidanceProgress();
}

function renderLetterFeedback(result, reveal = false) {
  if (!result) { $('letter-feedback').hidden = true; return; }
  $('letter-feedback').innerHTML = result.letters.map(entry => {
    const text = reveal ? entry.expected || entry.actual : entry.actual || '?';
    const status = entry.correct || reveal ? 'correct' : '';
    return `<span class="letter-tile ${status}${text === ' ' ? ' space' : ''}" aria-label="${escape(text === ' ' ? 'space' : text)}: ${entry.correct || reveal ? 'correct' : entry.actual ? 'try again' : 'missing'}">${escape(text === ' ' ? '·' : text)}</span>`;
  }).join('');
  $('letter-feedback').hidden = false;
}

function renderCopyPace() {
  const p = profile();
  const round = p.round;
  const goal = responseGoal(p);
  const limit = goal * 1000;
  const responses = copyResponses(round);
  const measured = measuredResponse;
  const headCopy = measured(round?.headCopyMs);
  const corrected = round?.plays === 1 && round?.mistakes?.some(Boolean);
  const adaptive = p.settings.timingMode !== 'fixed';
  const times = responses.filter(measured);
  const slowest = times.length ? Math.max(...times) : null;
  const seconds = ms => `${(ms / 1000).toFixed(ms < 1000 ? 2 : 1)}s`;
  let pace = 'ready';
  let label = `${adaptive ? 'Auto' : 'Goal'} ${goal}s`;
  let description = `${adaptive ? 'Adaptive' : 'Fixed'} goal: type each letter within ${goal}s of its last beep, or head-copy the whole group and finish within ${goal}s × its length after the last beep.`;
  let symbol = 'clock';
  if (corrected || round?.assisted || round?.plays > 1 || round?.attempts > 1 || round?.completed && !round.clean) {
    pace = 'practice';
    label = 'Practice copy';
    description = corrected ? 'Corrected letters appear in amber and are saved for review. Quick-copy readiness is measured before corrections.' : 'Assisted copies help you learn; quick-copy readiness is measured on the first listen.';
  } else if (slowest !== null && slowest > limit) {
    pace = 'slow';
    label = `Slower · ${seconds(slowest)}`;
    description = headCopy ? `Head-copy entry took ${seconds(round.headCopyMs * round.target.replaceAll(' ', '').length)} after the group. Your allowance is ${goal}s × its length.` : `Correct entry took up to ${seconds(slowest)} per letter. The goal is ${goal}s per letter.`;
  } else if (times.length && times.length === responses.length) {
    pace = 'quick';
    symbol = 'check';
    label = round?.completed ? `Quick · ${seconds(slowest)}` : 'Quick so far';
    description = headCopy ? `Head-copy within the group allowance: ${goal}s × ${round.target.replaceAll(' ', '').length} letters, starting at the final beep ending.` : `${times.length} letter${times.length === 1 ? '' : 's'} within the ${goal}s goal; slowest response ${seconds(slowest)}.`;
  } else if (round?.completed) {
    pace = 'unmeasured';
    label = 'Not timed';
    description = 'This copy has no complete response timing. Type along after each sound, or listen to the whole group and then type it.';
  }
  if (round?.byEar) {
    const independent = round.completed && round.clean && !round.visualUsed;
    pace = independent ? 'quick' : round.assisted || round.visualUsed || corrected ? 'practice' : 'ready';
    label = independent ? 'Copied by ear' : pace === 'practice' ? 'Guided copy' : 'Accuracy goal';
    symbol = independent ? 'check' : 'headphones';
    description = 'Six accurate letters on the first listen and try, with no visual help, and a clean final answer finish this checkpoint. No speed requirement; speed bonuses are optional. Timing controls below apply to normal course mastery.';
  }
  if (round?.focus) {
    pace = round.completed && round.clean ? 'quick' : round.assisted || corrected ? 'practice' : 'ready';
    label = pace === 'quick' ? 'Clean copy' : pace === 'practice' ? 'Practice copy' : 'Accuracy goal';
    symbol = pace === 'quick' ? 'check' : 'headphones';
    description = 'Two accurate singles per sound, then two clean pairs and triples where taught. This exercise has no speed requirement. Timing controls apply to normal course mastery.';
  }
  const badge = $('copy-pace');
  badge.dataset.pace = pace;
  badge.innerHTML = `${icon(symbol, true)}<span>${label}</span>${icon('down', true)}`;
  badge.title = `${description} Adjust response timing.`;
  badge.setAttribute('aria-label', `${label}. Adjust response timing. Current goal ${goal} seconds per letter. ${adaptive ? 'Adaptive' : 'Fixed'} mode.`);
  $$('[data-value="recallSeconds"]').forEach(output => { output.textContent = goal; });
  $$('[data-timing-description]').forEach(output => { output.textContent = adaptive ? 'Adjusts after every four accurate first-listen answers. Uses your recent response times. Moving the slider switches to Fixed.' : 'Your chosen window stays fixed. Type along, or head-copy the whole group before typing.'; });
  document.querySelector('.copy-area').dataset.pace = pace;
  if (morseTrace?.round === round) {
    const feedback = copyFeedback(round);
    morseTrace.groups.forEach((group, index) => {
      const start = Number(group.dataset.responseIndex);
      const count = Number(group.dataset.responseCount);
      const samples = feedback.slice(start, start + count);
      const correct = samples.length === count && samples.every(sample => sample.correct);
      const ms = correct && samples.every(sample => measured(sample.ms)) ? Math.max(...samples.map(sample => sample.ms)) : null;
      const timed = measured(ms);
      group.classList.toggle('is-quick', timed && ms <= limit);
      group.classList.toggle('is-slow', timed && ms > limit);
      group.classList.toggle('is-copied', correct && !timed);
      group.title = timed ? `Character ${index + 1}: ${ms <= limit ? 'quick' : 'slower'} · ${seconds(ms)} / ${goal}s goal${headCopy ? ' · head-copy average' : ''}` : correct ? `Character ${index + 1}: ${samples.some(sample => sample.corrected) ? 'corrected · practice copy' : 'correct · not timed; no quick-copy credit'}` : '';
    });
  }
}

function renderPractice() {
  const p = profile();
  const settings = p.settings;
  const round = p.round;
  const focused = round?.focus && p.focus?.active;
  const listening = round?.byEar && activeListening(p);
  $('receiver-stage').classList.toggle('is-by-ear', !!listening);
  document.querySelector('.receiver').dataset.listening = String(!!listening);
  const mission = isEndless(settings) ? radioMission(p.endless) : null;
  const stage = isGrowingCourse(settings) ? courseStage(settings.courseLevel) : null;
  $('listen-chapter').textContent = mission ? 'Endless radio' : stage ? rxChapter(settings.courseLevel) : settings.lesson === 'koch' ? 'Koch lessons' : 'Custom listening practice';
  $('receiver-heading').textContent = listening ? 'Copy by ear' : focused ? 'Character review' : mission ? mission.label :
    stage ? stage.label : LESSONS.find(lesson => lesson.id === settings.lesson).name + ' · ' + CONTENT[settings.content];
  $('learn-label').textContent = stage?.audioCourse ? 'Reference' : stage?.legacyLevel >= 153 && stage.legacyLevel <= 196 ? 'Learn symbols' : stage?.kind === 'frequencies' ? 'Learn frequencies' : stage?.shortCopies ? 'Lesson reference' : stage?.catalogue ? 'Learn phrases' : 'Learn letters';
  $('receiver-stage').dataset.track = isEndless(settings) ? 'endless' : 'course';
  $('practice-instruction').hidden = !mission;
  $('practice-instruction').textContent = mission ? `${mission.call} · ${mission.number}/${mission.total} · ${mission.label}` : '';
  $('empty-practice').hidden = Boolean(round);
  $('receiver-stage').hidden = !round;
  document.querySelector('.copy-area').hidden = !round;
  $('empty-copy').textContent = emptyCopy();
  const tally = stage?.audioNumbers ? `${stage.digits.length}/10 digits · by ear` : `${settings.courseCount}/26 letters${alphabetFor(settings).length > settings.courseCount ? ` + ${alphabetFor(settings).length - settings.courseCount} symbols` : ''}${stage?.audioCourse ? ' · by ear' : ''}`;
  $('signal-level').innerHTML = listening ? `By ear · ${listening.letters}/${LISTENING_GOAL} letters<span class="course-tally"> · after level ${listening.level}</span>` : focused ? `Focus · ${escape([...focused.sounds].join(' '))}<span class="course-tally">then level ${settings.courseLevel}</span>` : isEndless(settings) ? `Paragon ${p.endless.rank}` : `Level ${levelNumber(settings)}${isGrowingCourse(settings) ? `<span class="course-tally">/${COURSE_LEVELS} · ${tally}</span>` : ''}`;
  $('return-course').hidden = !focused && !listening;
  $('return-course').textContent = listening ? listening.maintenance ? 'Back to course' : 'Practice with help' : `Back to ${settings.courseLevel}`;
  $('return-course').setAttribute('aria-label', listening ? listening.maintenance ? 'Return to the numbered lesson. Refresher progress stays saved.' : 'Practice with visual help. Earned listening letters stay saved.' : `Back to level ${settings.courseLevel}`);
  if (focused) $('return-course').setAttribute('aria-keyshortcuts', 'Escape');
  else $('return-course').removeAttribute('aria-keyshortcuts');
  $('learn-letters').hidden = !!focused || !!listening && !listening.maintenance;
  $('skip-button').hidden = !!focused || !!listening;
  const answerLength = round?.target.replaceAll(' ', '').length || settings.level;
  $('answer-length').textContent = `${answerLength} character${answerLength === 1 ? '' : 's'}${settings.content === 'phrases' ? ' + spaces' : ''}`;
  const input = $('answer');
  input.inputMode = focused ? /^\d+$/.test(focused.sounds) ? 'numeric' : 'text' : !listening && (stage?.kind === 'frequencies' || stage?.audioNumbers) ? 'numeric' : 'text';
  const draft = round?.completed ? '' : round?.draft || '';
  if (input.value !== draft) input.value = draft;
  input.disabled = !round;
  const revealed = !!round?.answerRevealed;
  $('revealed-answer').hidden = !revealed;
  $('revealed-target').textContent = revealed ? round.target : '';
  $('answer').readOnly = revealed;
  $('round-result').hidden = !round?.completed || revealed;
  $('answer-form').hidden = revealed;
  $('hint-panel').hidden = !round?.hintOpen || round.completed;
  $('hint-button').setAttribute('aria-expanded', String(Boolean(round?.hintOpen && !round.completed)));
  $('skip-button').disabled = Boolean(round?.completed);
  $('hint-button').disabled = Boolean(round?.completed);
  $('answer-feedback').className = 'feedback';
  $('letter-feedback').hidden = true;
  $('feedback-placeholder').hidden = Boolean(round?.completed || round?.attempts);
  $('feedback-placeholder').textContent = listening ? 'First listen · accuracy goal' : guidedListeningPractice(p) ? `${p.listening.cooldown} guided letters before By ear returns` : 'Auto-check on';
  if (round?.completed) {
    const answer = escape(round.target);
    if (round.solved) {
      const next = nextPracticeStep(p);
      $('answer-feedback').textContent = celebrating ? isEndless(settings) ? `Paragon ${p.endless.rank} No answer needed.` : next?.addedCharacter ? `${next.addedCharacter} is next. No answer needed.` : `Level ${levelNumber(settings)} mastered No answer needed.` : round.clean && !round.quick ? settings.timingMode === 'adaptive' ? 'Correct. Timing recorded.' : 'Correct. Outside the time goal.' : nextSignalTimer !== null ? next ? nextStepCopy(next) : round.quick ? 'Quick copy. Next signal…' : 'Correct. Next signal…' : 'Correct. Press Enter for the next signal.';
      if (round.mistakes?.some(Boolean)) $('answer-feedback').textContent = `Corrected · ${[...new Set(round.mistakes.filter(Boolean).map(item => item.expected))].join(' ')} needs practice.`;
      else if (focused) $('answer-feedback').textContent = round.focusComplete ? `Focus complete Back to level ${settings.courseLevel}…` : 'Correct. Next signal…';
      $('answer-feedback').classList.add('success');
      if (round.clean && copyResponses(round).some(ms => ms !== null && ms > responseGoal(p) * 1000)) $('answer-feedback').classList.add('slower');
      $('result-copy').innerHTML = `<span class="answer-reveal">✓ ${answer}</span><span>· +${round.awarded} coins</span>${round.speedBonus ? `<span class="quick-bonus">(${round.speedBonus} for quick copy)</span>` : ''}`;
    } else {
      $('answer-feedback').textContent = revealed ? 'Choose Continue when you’re ready.' : 'Answer shown. Enter starts the next signal.';
      $('result-copy').innerHTML = `<span>The signal was</span><span class="answer-reveal">${answer}</span><span>· No points lost</span>`;
    }
  } else if (round?.attempts) {
    $('answer-feedback').textContent = round.attempts >= 3 ? 'Replay or use Help.' : 'Incorrect. Cleared; replaying.';
    $('answer-feedback').classList.add('incorrect');
    renderLetterFeedback(gradeAnswer(round.target, round.lastGuess ?? round.firstGuess ?? round.draft));
  } else {
    $('answer-feedback').textContent = round?.introduction ? `New ${/^[A-Z]$/.test(round.target) ? 'letter' : 'sound'} ${round.target}. Listen, then type ${round.target}.` : round?.heard ? 'Type what you hear.' : 'Press Play once, then listen and type.';
  }
  if (revealed) $('answer-feedback').textContent = 'Answer revealed. Choose Continue when ready.';
  else if (listening) {
    $('answer-feedback').textContent = round.completed ? round.byEarComplete ? 'Six letters copied by ear. Back to your course…' : round.byEarDeferred ? listening.maintenance ? 'Refresher paused. Back to course practice. Progress saved.' : 'Guided practice before the next attempt. Progress saved.' : round.solved ? round.clean && !round.visualUsed ? 'Copied by ear. Next signal…' : 'Assisted copy. Next signal…' : 'Review the pattern. Next signal…' : 'Copy by ear. Accuracy goal; no time limit.';
  }

  renderPath();
  renderAudioState();
  renderCopyPace();
}

function renderPath() {
  const p = profile();
  const listening = activeListening(p);
  $('mastery-info').hidden = false;
  $('mastery-info').disabled = !!listening || focusCardOpen();
  $('mastery-dots').dataset.count = listening ? String(LISTENING_GOAL) : '20';
  $('mastery-copy').setAttribute('aria-live', listening ? 'polite' : 'off');
  $('mastery-copy').setAttribute('aria-atomic', 'true');
  if (listening) {
    $('path-title').textContent = listening.maintenance ? listening.label : 'By ear checkpoint';
    $('mastery-copy').textContent = listening.letters === LISTENING_GOAL && !listening.passed ? '6/6 letters · one clean copy to finish' : `${listening.letters}/${LISTENING_GOAL} letters copied by ear`;
    $('mastery-copy').title = 'Six correct letters on the first listen and try, with no visual help, and a clean final answer. Each accurate letter counts, even in a partly incorrect group; joined signals must be completely correct. There is no speed requirement. Earned letters stay saved.';
    $('mastery-info').setAttribute('aria-label', `${$('mastery-copy').textContent}. ${$('mastery-copy').title}`);
    $('mastery-info').title = $('mastery-copy').title;
    $('mastery-dots').innerHTML = Array.from({ length: LISTENING_GOAL }, (_, i) => `<i${i < listening.letters ? ' class="good"' : ''}></i>`).join('');
    $('level-path').hidden = true;
    return;
  }
  if (p.focus?.active) {
    const active = p.focus.active, { goal, done, phase } = focusProgress(active);
    $('focus-practice').style.setProperty('--focus-goal', goal);
    $('path-title').textContent = `Focus on ${[...active.sounds].join(' · ')}`;
    $('mastery-copy').textContent = `${done}/${goal} correct letters · ${['Complete', 'Singles', 'Pairs', 'Triples'][phase]}`;
    $('mastery-copy').title = 'Two correct singles per sound, then two clean pairs and two clean triples where taught. Accuracy counts; there is no speed gate.';
    $('mastery-info').setAttribute('aria-label', `${$('mastery-copy').textContent}. How this focus level works.`);
    $('mastery-info').title = 'How this focus level works';
    $('mastery-dots').innerHTML = Array.from({ length: goal }, (_, i) => `<i${i < done ? ' class="good"' : ''}></i>`).join('');
    $('level-path').hidden = true;
    return;
  }
  if (isEndless(p.settings)) {
    $('path-title').textContent = 'Endless radio';
    $('mastery-copy').textContent = `${p.endless.xp}/${rankGoal(p.endless.rank)} coins · ${p.endless.contacts} contacts`;
    $('mastery-info').setAttribute('aria-label', `${$('mastery-copy').textContent}. Paragon progression.`);
    $('mastery-info').title = 'Correct copies earn Paragon coins; a contact contains five messages.';
    $('mastery-dots').innerHTML = Array.from({ length: 20 }, (_, index) => `<i${index < p.endless.xp / rankGoal(p.endless.rank) * 20 ? ' class="good"' : ''}></i>`).join('');
    $('level-path').replaceChildren();
    $('level-path').hidden = true;
    return;
  }
  $('level-path').hidden = false;
  const growing = isGrowingCourse(p.settings);
  const level = levelNumber(p.settings);
  const maximum = growing ? COURSE_LEVELS : 10;
  const start = growing ? Math.max(1, Math.min(maximum - 9, level - 4)) : 1;
  $('path-title').textContent = growing ? 'Course progress' : 'Length progress';
  $('level-path').setAttribute('aria-label', growing ? `Choose course level; all ${COURSE_LEVELS} are available in Settings` : 'Choose answer length');
  $('level-path').innerHTML = Array.from({ length: 10 }, (_, index) => {
    const number = start + index;
    const settings = growing ? sanitizeSettings({ ...p.settings, courseLevel: number }) : { ...p.settings, level: number };
    const mastered = p.stats.mastery[practiceKey(settings)]?.mastered === true;
    const label = growing ? `${courseStage(number).label}, ${settings.courseCount} letters` : `${number} character${number === 1 ? '' : 's'}`;
    return `<button type="button" class="level-stop${level === number ? ' current' : ''}${mastered && number !== level ? ' mastered' : ''}" data-level="${number}" aria-label="Level ${number}: ${label}${mastered ? ', mastered' : ''}"${level === number ? ' aria-current="step"' : ''}><span>${mastered && level !== number ? icon('check', true) : number}</span></button>`;
  }).join('');
  const mastery = masteryFor(p);
  const next = nextPracticeStep(p);
  let masteryCopy = `${Math.min(mastery.good, 18)}/18 quick · ${mastery.total}/20 letters`;
  if (mastery.windowReady && mastery.focusReady && !mastery.copiesReady) masteryCopy = `${mastery.cleanCopies}/${mastery.requiredCopies} different quick, clean copies`;
  if (mastery.windowReady && mastery.focusReady && !mastery.coverageReady) masteryCopy = `${mastery.requiredSounds.length - mastery.missingSounds.length}/${mastery.requiredSounds.length} review sounds · next ${mastery.missingSounds[0]}`;
  if (mastery.windowReady && !mastery.focusReady) masteryCopy = `${mastery.focusCharacter} · ${mastery.focusGood}/${COURSE_FOCUS_COPIES} quick copies to move on`;
  if (mastery.mastered && growing && level === maximum) {
    masteryCopy = p.endless.unlocked ? 'Final lesson mastered.' : 'Final lesson mastered. Finish level 400 to unlock endless radio.';
  } else if (mastery.mastered) masteryCopy = next?.addedCharacter ? `Mastered. ${next.addedCharacter} is next.` : level === maximum ? 'Level 10 mastered' : next ? `Mastered. Level ${next.courseLevel ?? next.level} is next.` : p.round?.quick ? 'Mastered. Try another lesson.' : 'One quick copy to move on.';
  if (mastery.mastered && listeningComesNext(next)) masteryCopy = `Mastered. Six letters by ear, then level ${next.courseLevel}.`;
  $('mastery-copy').textContent = p.rxReplay && !mastery.mastered ? `Replay · ${masteryCopy}` : masteryCopy;
  $('mastery-copy').title = `Each dot is one letter guess. Mastery needs 18 quick, correct letters in the last 20, and a quick, clean final answer.${mastery.focusCharacter ? ` The latest ${COURSE_FOCUS_COPIES} copies of ${mastery.focusCharacter} at this length must also be quick and correct.` : ''}${mastery.requiredSounds.length ? ` Review sounds: ${mastery.requiredSounds.join(', ')}. Each needs a quick, correct copy in this level.` : ''}`;
  $('mastery-info').setAttribute('aria-label', `${masteryCopy}. How you level up.`);
  $('mastery-info').title = 'How you level up: timing and current requirements';
  $('mastery-dots').innerHTML = Array.from({ length: 20 }, (_, index) => `<i${index < mastery.total ? ` class="${mastery.history[index] ? 'good' : 'missed'}"` : ''}></i>`).join('');
  if ($('mastery-dialog').open) renderMasteryExplanation();
}

function renderMasteryExplanation() {
  const p = profile();
  const mastery = masteryFor(p);
  const goal = responseGoal(p);
  const length = p.round?.target.replaceAll(' ', '').length || p.settings.level;
  $('mastery-timing-mode').textContent = `${p.settings.timingMode === 'fixed' ? 'Fixed' : 'Adaptive'} · ${goal}s per letter`;
  $('mastery-along-example').textContent = `${goal}s after each letter ends`;
  $('mastery-head-example').textContent = `${Number((goal * length).toFixed(1))}s after the whole group ends (${length} ${length === 1 ? 'letter' : 'letters'})`;
  $('mastery-along-example').parentElement.hidden = p.settings.copyMode === 'head';
  document.querySelector('.timing-example').setAttribute('aria-label', p.settings.copyMode === 'head' ? 'Head-copy timing' : 'Two ways to copy');
  $('mastery-timing-description').textContent = p.settings.timingMode === 'fixed' ? 'Your window stays at the value you chose. You can turn Adaptive on by tapping the time badge.' : 'Your latest accurate first-listen answers set the window, from 0.5–4s per letter. It adjusts every four clean answers, allowing more time when needed and tightening by at most 0.1s at a time. Accuracy still decides progression.';
  const finishReady = !!(p.round?.solved && p.round.quick);
  $('mastery-window-count').textContent = `${mastery.total}/20`;
  $('mastery-quick-count').textContent = `${Math.min(mastery.good, 18)}/18`;
  $('mastery-window-rule').classList.toggle('is-ready', mastery.total === 20);
  $('mastery-quick-rule').classList.toggle('is-ready', mastery.good >= 18);
  $('mastery-focus-rule').hidden = !mastery.focusCharacter;
  $('mastery-focus-label').textContent = `New sound ${mastery.focusCharacter} · ${mastery.focusGood}/${COURSE_FOCUS_COPIES} quick`;
  $('mastery-focus-description').textContent = `The latest ${COURSE_FOCUS_COPIES} copies of ${mastery.focusCharacter} at this answer length must all be quick and correct.`;
  $('mastery-focus-rule').classList.toggle('is-ready', mastery.focusReady);
  $('mastery-messages-rule').hidden = !mastery.requiredCopies;
  $('mastery-messages-count').textContent = `${mastery.cleanCopies}/${mastery.requiredCopies}`;
  $('mastery-messages-rule').classList.toggle('is-ready', mastery.copiesReady);
  $('mastery-review-rule').hidden = !mastery.requiredSounds.length;
  $('mastery-review-count').textContent = `${mastery.requiredSounds.length - mastery.missingSounds.length}/${mastery.requiredSounds.length}`;
  $('mastery-review-description').textContent = mastery.missingSounds.length ? `Still to copy correctly within your goal: ${mastery.missingSounds.join(', ')}.` : 'Every required review sound has a quick, correct copy in this level.';
  $('mastery-review-rule').classList.toggle('is-ready', mastery.coverageReady);
  $('mastery-finish-rule').classList.toggle('is-ready', finishReady);
  $('mastery-finish-count').textContent = finishReady ? 'Done' : 'Needed';
}

function weakCharacters() {
  return practiceNeeds(profile().review);
}

let progressActivity = 'listen';
function renderJourney() {
  const p = profile();
  const checkpoint = activeListening(p);
  const taught = checkpoint ? checkpointSettings(p.settings, checkpoint.level) : p.settings;
  const signs = isGrowingCourse(taught) || isEndless(taught) ? courseStage(taught.courseLevel).prosigns || [] : [];
  const sounds = [...alphabetFor(taught), ...signs];
  const phases = sounds.map(sound => ({ sound, phase: visualHelpPhase(p.review, sound, signs) }));
  const completed = Object.entries(p.listening.records).filter(([id, record]) => id.startsWith(`${p.settings.copyMode}:`) && record.passed).length;
  $('listening-summary').textContent = `${completed} checkpoint${completed === 1 ? '' : 's'} complete · ${phases.filter(entry => entry.phase === 'request').length}/${sounds.length} sounds ready without the pattern`;
  $('listening-confidence').innerHTML = phases.map(({ sound, phase }) => `<span class="confidence-sound" data-phase="${phase}" title="${escape(sound)}: ${phase === 'live' ? 'Learn with the pattern' : phase === 'review' ? 'Pattern after your answer' : 'Pattern only when requested'}"><strong>${escape(sound.length > 1 ? `<${sound}>` : sound)}</strong><small>${phase === 'live' ? 'Learn' : phase === 'review' ? 'Review' : 'By ear'}</small></span>`).join('');
  const stats = p.stats;
  const badges = new Set([...collectedBadges(p), ...earnedSendBadges(p.sending)].map(b => b.id));
  const guided = isGrowingCourse(p.settings);
  $('course-count').textContent = guided ? `Level ${p.settings.courseLevel}/${COURSE_LEVELS}` : $('lesson-name').textContent;
  $('course-journey-copy').textContent = `${sounds.length} sounds in this activity. Learn, Review and By ear show when each pattern is available.`;
  $('copying-styles').innerHTML = ['flexible', 'head'].map(mode => {
    const entry = stats.modes[mode];
    return `<div class="copying-style"><strong>${mode === 'head' ? 'Head-copy · listen first' : 'Flexible copying'}</strong><span>${entry.total ? `${entry.total} completed · ${Math.round(entry.clean / entry.total * 100)}% first-listen accuracy · ${entry.quick} quick copies · best ${entry.best} characters` : mode === 'head' ? 'Hear the whole signal, then type. No answers recorded yet.' : 'Type as you listen or after the signal. No answers recorded yet.'}</span></div>`;
  }).join('');
  const pairs = confusionPairs(p.review);
  $('confusion-pairs').hidden = !pairs.length;
  $('confusion-pairs').innerHTML = pairs.map(pair => `<span class="confusion-pair"><b>${escape(pair.sound)} → ${escape(pair.other)}</b><span>${pair.count} ${pair.count === 1 ? 'mix-up' : 'mix-ups'}</span></span>`).join('');
  $('radio-journey').hidden = !p.endless.unlocked;
  $('radio-journey-progress').textContent = `Paragon ${p.endless.rank} · ${p.endless.xp}/${rankGoal(p.endless.rank)} coins · ${p.endless.contacts} completed contacts`;
  const send = progressActivity === 'send';
  $('send-progress-panels').hidden = !send;
  $('listen-progress-panels').hidden = send;
  $('progress-listen').setAttribute('aria-pressed', String(!send));
  $('progress-send').setAttribute('aria-pressed', String(send));
  $('progress-total').textContent = `${governingXP(p).toLocaleString()} available coins · ${badges.size} badges`;
  const unlocked = canOpenShack(), lockMessage = `The Shack unlocks at ${SHACK_UNLOCK_XP.toLocaleString()} lifetime coins`;
  $('progress-total').disabled = !unlocked;
  $('progress-total').title = unlocked ? 'Open The Shack' : lockMessage;
  const first = { total: 0, clean: 0 }, sendDays = {}, sendingDays = {}, recentDays = {};
  for (const row of Object.values(p.sending.activity || {})) {
    first.total += row.first; first.clean += row.clean;
    for (const day of row.days) sendDays[day] = 1;
    for (const [day,n] of Object.entries(row.counts || {})) sendingDays[day] = (sendingDays[day] || 0) + n;
  }
  for (const row of p.sending.results) {
    const day = localDay(new Date(row.at)); sendDays[day] = 1;
    recentDays[day] = (recentDays[day] || 0) + 1;
  }
  for (const [day,n] of Object.entries(recentDays)) sendingDays[day] = Math.max(sendingDays[day] || 0,n);
  for (const row of p.sending.sessionHistory?.fragments || []) {
    sendDays[localDay(new Date(row.start))] = sendDays[localDay(new Date(row.end))] = 1;
  }
  const listeningStreak = dayStreak(stats), sendingStreak = dayStreak({days:sendDays});
  const streak = send ? sendingStreak : listeningStreak;
  const streakText = days => days + (days === 1 ? ' day' : ' days');
  const txCards = [
    ['CLEAN SIGNALS SENT', p.sending.clean.toLocaleString(), `${p.sending.attempts.toLocaleString()} sending attempts`],
    ['FIRST-ATTEMPT ACCURACY', first.total ? Math.round(100 * first.clean / first.total) + '%' : '—', `${first.clean} of ${first.total} exercises clean on the first attempt since tracking began`],
    ['SENDING STREAK', streakText(sendingStreak), 'Consecutive days of sending practice'],
  ];
  const rxCards = [
    ['SIGNALS COPIED', stats.solved.toLocaleString(), `${stats.total.toLocaleString()} rounds of listening`],
    ['FIRST-LISTEN ACCURACY', stats.total ? Math.round(100 * stats.clean / stats.total) + '%' : '—', 'Correct, first try, without help'],
    ['LISTENING STREAK', streakText(listeningStreak), `${stats.bestStreak} clean copies in your best run`],
  ];
  const weakSend = Object.entries(p.sending.sounds).filter(([, row]) => row.recent.includes(false))
    .sort(([, a], [, b]) => a.recent.filter(Boolean).length / a.recent.length - b.recent.filter(Boolean).length / b.recent.length);
  $('send-weak-characters').innerHTML = weakSend.length ? '<div class="weak-chips">' + weakSend.map(([c, row]) =>
    `<span class="weak-item"><strong>${escape(c)}</strong><small>${row.recent.filter(Boolean).length}/${row.recent.length} correct</small></span>`).join('') + '</div>' : '<p class="empty-note">No recent missed patterns.</p>';
  const back = $('progress-return');
  if (progressReturn === 'shack' && !unlocked) progressReturn = 'practice';
  back.dataset.view = progressReturn;
  back.textContent = '← Back to ' + ({practice:'RX',send:'TX',shack:'The Shack',lab:'Settings'}[progressReturn] || 'RX');
  const [cards, alternate] = send ? [txCards, rxCards] : [rxCards, txCards];
  $('stats-grid').innerHTML = cards.map((card, i) => {
    const [label, value, caption] = card.map((text, j) =>
      `<span class="stat-pair" data-alternate="${escape(alternate[i][j])}"><span>${escape(text)}</span></span>`);
    return `<article class="card stat-card"><span class="eyebrow">${label}</span><strong>${value}</strong><p>${caption}</p></article>`;
  }).join('') + `<button type="button" class="card stat-card shack-xp" data-view="shack" ${unlocked ? '' : 'disabled'}><span class="eyebrow">AVAILABLE COINS</span><strong>${governingXP(p).toLocaleString()} coins</strong><span>${unlocked ? 'Open The Shack →' : lockMessage}</span></button>`;
  const activity = send ? sendingDays : stats.days;
  const verb = send ? 'sent' : 'copied';
  $('week-unit').textContent = send ? 'Sent signals' : 'Copied signals';
  $('goal-kind').textContent = send ? 'Daily sending goal' : 'Daily listening goal';
  $('daily-unit').textContent = 'signals ' + verb + ' today';
  $('daily-progress').setAttribute('aria-label', $('goal-kind').textContent);
  $('streak-number').textContent = streak ? `${streak}-day ${send ? 'sending' : 'listening'} streak` : 'No streak';
  $('streak-caption').textContent = 'Consecutive practice days';
  const count = activity[localDay()] || 0;
  $('daily-count').innerHTML = `${count}<span> / ${p.settings.goal}</span>`;
  $('daily-progress').setAttribute('aria-valuemax', p.settings.goal);
  $('daily-progress').setAttribute('aria-valuenow', Math.min(count, p.settings.goal));
  $('daily-progress').setAttribute('aria-valuetext', `${count} of ${p.settings.goal} signals ${verb} today`);
  $('daily-progress').firstElementChild.style.width = `${Math.min(100, count / p.settings.goal * 100)}%`;
  $('daily-message').textContent = count >= p.settings.goal ? 'Daily goal reached.' : `${p.settings.goal - count} more to reach today’s goal.`;
  $('xp-count').textContent = `${(send ? p.sending.earned : Math.max(0,p.stats.xp - p.sending.earned)).toLocaleString()} coins`;
  const days = Array.from({ length: 7 }, (_, index) => { const date = new Date(); date.setDate(date.getDate() - 6 + index); return { date, count: activity[localDay(date)] || 0 }; });
  const max = Math.max(5, ...days.map(d => d.count));
  $('weekly-chart').innerHTML = days.map(({ date, count }, index) => `<div class="week-day${index === 6 ? ' today' : ''}"><strong>${count}</strong><div class="week-bar" data-count="${count}"></div><span>${date.toLocaleDateString(undefined, { weekday: 'short' })}</span></div>`).join('');
  $$('#weekly-chart .week-bar').forEach(bar => { bar.style.height = `${Math.max(2, Number(bar.dataset.count) / max * 120)}px`; });
  $('weekly-chart').setAttribute('aria-label', days.map(({ date, count }) => `${date.toLocaleDateString(undefined, { weekday: 'long' })}: ${count} signals ${verb}`).join('; '));
  const weak = weakCharacters();
  $('weak-characters').innerHTML = weak.length ? `<div class="weak-chips">${weak.map(([c, s]) => `<button type="button" class="weak-item" data-character="${escape(c)}" aria-label="Listen to ${escape(c)}, ${s.correct} of ${s.seen} recent first attempts correct"><strong>${escape(c.length > 1 ? `<${c}>` : c)}</strong><small>${Math.round(s.correct / s.seen * 100)}%</small><small>${s.correct}/${s.seen} correct</small></button>`).join('')}</div>` : '<p class="empty-note">No recent mistakes recorded.</p>';
  $('practice-weak').disabled = !weak.length;
  const badgeCard = (badge,index,collection) => `<article class="card badge-card${badges.has(badge.id) ? ' earned' : ''}" data-badge="${badge.id}" data-metal="${['copper','steel','gold','platinum'][Math.floor(index*4/collection.length)]}"><span class="badge-symbol">${icon(badge.icon)}</span><div><strong>${badge.title}</strong><p>${badge.description}</p><span class="badge-status">${badges.has(badge.id) ? 'EARNED' : 'NOT EARNED'}</span></div></article>`;
  $('badge-grid').innerHTML = BADGES.map(badgeCard).join('');
  $('send-badge-grid').innerHTML = SEND_BADGES.map(badgeCard).join('');
  const recent = practiceSessions(p).slice(0, 10);
  $('recent-sessions').innerHTML = recent.length ? `<table class="round-table session-table"><thead><tr><th scope="col">Started</th><th scope="col">Activity</th><th scope="col">Duration</th><th scope="col">Answers</th><th scope="col">Copied / clean sends</th></tr></thead><tbody>${recent.map(s => {
    const started = new Date(s.start).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    return `<tr><td>${escape(started)}</td><td>${s.activity}${s.partial ? ' (partial)' : ''}</td><td>${sessionDuration(s.duration)}</td><td>${s.answers.toLocaleString()}</td><td class="clean-label">${s.correct.toLocaleString()}</td></tr>`;
  }).join('')}</tbody></table>` : '<p class="empty-note">No practice sessions recorded.</p>';
}

function governingXP(p) {
  return balances(p.shack,storage.scoreTotal(p)).xp;
}

function showOperator(entry) {
  const own=!entry, p=profile();
  $('operator-profile-title').textContent=own ? 'My profile' : 'Operator profile';
  const details=entry || {callsign:p.callsign || shack.call,xp:governingXP(p),lifetimeXP:storage.scoreTotal(p),
    equipped:p.shack?.equipped.map(slot=>slot?.id || null),achievements:{...operatorAchievements(p),qsls:storage.qslCards(p)}};
  $('operator-profile-body').innerHTML=operatorProfile({...details,lifetimeXP:details.lifetimeXP ?? details.xp});
  $('operator-profile-body').querySelectorAll('[data-portrait]').forEach(drawGear);
  openDialog('operator-profile-dialog');
}
$('my-operator-profile').addEventListener('click',()=>showOperator());
$('leaderboard-rows').addEventListener('click',event=>{
  const button=event.target.closest('[data-operator]');
  if (!button || !publicOperators.has(button.dataset.operator)) return;
  showOperator(publicOperators.get(button.dataset.operator));
});
// Observe the band without joining a frequency or taking input focus.
let presenceTimer, lastPresence, presenceVisit=0;
async function checkBandPresence() {
  clearTimeout(presenceTimer);
  const visit=++presenceVisit, tab=$('nav-shack');
  if (document.hidden || tab.hidden) { lastPresence=null; tab.classList.remove('occupied','arrival'); }
  else try {
    const current=await stationFor(profile().id).exchange('shack/presence');
    if (visit!==presenceVisit) return;
    const pulse=current.online>0 && lastPresence?.instance===current.instance && current.arrivals>lastPresence.arrivals;
    tab.classList.toggle('occupied',current.online>0);
    tab.title=current.online+' on air';
    if (!current.online) tab.classList.remove('arrival');
    if (pulse) tab.classList.add('arrival');
    lastPresence=current;
  } catch {
    if(visit!==presenceVisit)return;
    tab.classList.remove('occupied','arrival'); tab.removeAttribute('title'); lastPresence=null;
  }
  if (visit===presenceVisit && !document.hidden) presenceTimer=setTimeout(checkBandPresence,4500);
}
$('nav-shack').addEventListener('animationend',()=> $('nav-shack').classList.remove('arrival'));
document.addEventListener('visibilitychange',checkBandPresence);
window.addEventListener('offline',()=>{clearTimeout(presenceTimer); presenceVisit++;lastPresence=null;const tab=$('nav-shack');tab.classList.remove('occupied','arrival');tab.removeAttribute('title');});
window.addEventListener('online',()=>{lastPresence=null;void checkBandPresence();});
window.addEventListener('pagehide',()=>{clearTimeout(presenceTimer); presenceVisit++;lastPresence=null;});
window.addEventListener('pageshow',checkBandPresence);
const inputCard=$('input-settings'), inputHome=inputCard.parentNode, nextInputCard=inputCard.nextElementSibling;
function showShackInputs() {
  $('shack-input-body').append(inputCard);
  openDialog('shack-input-dialog');
  renderControls();
  sender.updateActivity(); sender.renderInput();
}
$('shack-input-dialog').addEventListener('close',()=>{
  if ($('shack-input-dialog').open) return;
  inputHome.insertBefore(inputCard,nextInputCard);
  renderControls();
  sender.updateActivity(); sender.renderInput();
});
for (const id of ['shack-input-dialog','operator-profile-dialog','equipment-dialog']) {
  $(id).addEventListener('close',()=>{
    if (view==='shack' && !document.querySelector('dialog[open]')) shack.focus();
  });
}
for (const activity of ['listen', 'send']) $('progress-' + activity).addEventListener('click', () => {
  progressActivity = activity;
  renderJourney();
});

function saveSharing(callsign, enabled, explicit = true) {
  const p = profile(), previous = { callsign: p.callsign, leaderboard: p.leaderboard };
  try {
    if (!explicit && p.callsign === callsign && p.leaderboard === enabled) return;
    storage.atomic(() => { storage.chooseListing(p, callsign, enabled); storage.setItem(STORAGE_KEY, JSON.stringify(state)); });
  } catch (error) {
    Object.assign(p, previous);
    throw error;
  }
  leaderboardUpdated = 0;
  deviceSync.consentChanged();
}
function renderSavedProgress() {
  const p = profile();
  $('progress-summary').textContent = `Listening: Level ${levelNumber(p.settings)} · Sending: Level ${sendingLevelLabel(p.sending.level)}/${SENDING_LEVELS} · ${governingXP(p).toLocaleString()} coins`;
  if (deviceSync) renderDeviceSync(deviceSync.status);
  const retired = retiredMacLearner();
  $('start-fresh-mac').hidden = !mac;
  $('retired-learner').hidden = !retired;
  $('saved-callsign-settings').hidden = retired;
  $('delete-all-data').hidden = retired;
  $('storage-note').hidden = retired;
  if (retired) {
    $('previous-results').hidden = $('legacy-scores').hidden = true;
    $('delete-data-confirmation').hidden = true;
    return;
  }
  $('storage-note').textContent = window.morseMac ? 'Your progress is saved on this Mac. Sign in to sync it across devices.' :
    'Your progress is saved in this browser. Sign in before clearing site data.';
  const row = storage.row(p.id);
  const practice = row.practice?.call===p.callsign;
  const legacy = !!(p.callsign && p.leaderboard && !row.listings && !practice);
  $('use-total-xp').hidden = !legacy;
  $('use-total-xp').textContent = 'Show my total of ' + storage.scoreTotal(p).toLocaleString() + ' coins';
  $('sharing-label').textContent = practice ? 'Share my practice coins under this callsign' : 'Share my callsign profile on the Morse leaderboard';
  $('callsign-help').textContent = practice ? 'RX and TX rounds from this device count toward the existing station. Uncheck to stop sharing rounds from this device.' :
    legacy ? 'Your earlier choice shares new scores only. Choose below to include all earlier coins, or uncheck to hide your callsign.' :
    'Your shared profile shows coins, equipped gear, badges, QSL card count and levels cleared. Unchecking hides it when connected.';
  renderListingStatus();
  const held = row.listings ? [] : row.previousScores || [];
  $('previous-results').hidden = !held.length;
  if (held.length) {
    const xp = held.reduce((sum,r)=>sum+r.xp,0);
    $('previous-results-summary').textContent = held.length+' previously unsent results · '+xp.toLocaleString()+' coins for '+p.callsign+'.';
    $('share-previous-results').disabled = !p.leaderboard || !p.callsign;
  }
  const h=row.history;
  $('legacy-scores').hidden=practice || !!row.listings || h?.decision!=='pending';
  if (h?.decision==='pending' && $('publish-history').hidden) $('legacy-score-summary').textContent=h.xp.toLocaleString()+' coins from the previous desktop app. This stays private until you confirm.';
  if (!identityDirty) {
    $('learner-callsign').value = p.callsign || '';
    $('list-on-leaderboard').checked = p.leaderboard || !p.callsign && !storage.row().foundation && !storage.row().choiceSet;
  }
}

function renderListingStatus() {
  const p = profile(), row = storage.row(p.id), listing = row.listings?.[p.callsign];
  const intent = row.visibilityQueue?.[0];
  if (row.practice?.call===p.callsign) {
    const pending=row.scores.reduce((sum,result)=>sum+result.xp,0);
    const board=row.practice.visible ? `${p.callsign} · ${row.practice.xp.toLocaleString()} leaderboard coins` : 'Station hidden';
    const delivery=p.leaderboard ? (pending ? `${pending.toLocaleString()} coins waiting to upload` : 'Practice shared') : 'Practice sharing off';
    $('listing-state').textContent=deviceSync?.scoreError || row.listingError || `${board} · ${delivery}`;
    return;
  }
  $('listing-state').textContent = deviceSync?.scoreError || row.listingError || (intent ? `Waiting for the website to ${intent.visible ? 'show' : 'hide'} ${intent.call}.` :
    listing ? listing.visible ? `Visible on the leaderboard · ${balances(p.shack,listing.xp).xp.toLocaleString()} coins${deviceSync?.equipmentChange?.(row) ? ' · station update pending' : ' confirmed'}` : 'Hidden on the leaderboard.' : '');
}
async function refreshLeaderboard(force = false) {
  if (mac?.syncMode === 'staging') $('leaderboard-title').textContent = 'Local test leaderboard';
  else if (websiteOrigin === devOrigin) $('leaderboard-title').textContent = 'Dev leaderboard';
  if (mac?.syncMode === 'offline') {
    $('leaderboard-message').textContent = 'Offline practice';
    return;
  }
  if (!deviceSync || !force && Date.now() - leaderboardUpdated < 10000) return;
  if (leaderboardLoading) { leaderboardRefreshDue ||= force; return; }
  const owner = profile().id;
  leaderboardLoading = true;
  $('leaderboard-message').textContent = 'Loading…';
  try {
    await deviceSync.observeListing().catch(() => {});
    const result = await deviceSync.request('leaderboard');
    if (profile().id !== owner) { leaderboardRefreshDue = true; return; }
    if (result.erased) { deviceSync.receive(result, deviceSync.meta()); return; }
    const p = profile(), callsign = p.callsign;
    if (view === 'journey') renderJourney();
    const station = result.me?.callsign === callsign ? result.me : result.entries.find(entry => entry.callsign === callsign);
    publicOperators=new Map(result.entries.map(entry=>[entry.callsign,entry]));
    $('leaderboard-rows').innerHTML = result.entries.map(entry => `<tr${entry.callsign === callsign ? ' class="leaderboard-self"' : ''}><td>${entry.rank}</td><th scope="row"><button type="button" class="text-button" data-operator="${escape(entry.callsign)}" aria-haspopup="dialog">${escape(entry.callsign)}</button></th><td>${entry.xp.toLocaleString()}</td><td><span class="leaderboard-streak" aria-label="${entry.streak}-day practice streak">${entry.streak}<span aria-hidden="true">d</span></span></td></tr>`).join('');
    const pendingXP = storage.row(p.id).scores.reduce((sum, score) => sum + score.xp, 0);
    const row = storage.row(p.id), listing = row.listings?.[callsign];
    const comparison = station ? `${callsign} · #${station.rank} · ${station.xp.toLocaleString()} leaderboard coins` :
      listing?.visible ? `${callsign} · outside the top 50 · ${balances(p.shack,listing.xp).xp.toLocaleString()} leaderboard coins` :
      listing?.visible === false ? `${callsign} · hidden` : `${callsign} · outside the displayed rankings`;
    const change = row.visibilityQueue?.find(intent => intent.call === callsign);
    const status = change ? (change.visible ? ' · Sharing update pending' : ' · Waiting to stop sharing') : !p.leaderboard ? ' · Sharing off' : pendingXP ? ` · ${pendingXP.toLocaleString()} coins waiting to upload` : row.practice?.call===callsign ? ' · Practice shared from this device' : !row.listings ? ' · Only eligible shared results count. You can include earlier coins in Saved progress.' : '';
    const shared = station ? station.lifetimeXP ?? station.xp : listing?.visible ? listing.xp : null;
    const earned = storage.scoreTotal(p);
    const publicTotal = shared == null ? '' : ` · ${shared.toLocaleString()} shared lifetime coins`;
    const spending = station && shared > station.xp ? ' Equipment purchases reduce your leaderboard balance.' : '';
    $('leaderboard-me').textContent = callsign ? `${comparison}${publicTotal}.${spending} This learner has ${earned.toLocaleString()} lifetime coins · ${governingXP(p).toLocaleString()} available coins${status}` : '';
    $('leaderboard-message').textContent = result.entries.length ? 'Top 50 stations' : 'No leaderboard entries yet.';
    leaderboardUpdated = Date.now();
  } catch { publicOperators.clear(); $('leaderboard-rows').replaceChildren(); $('leaderboard-message').textContent = 'The leaderboard is offline. Your progress stays saved here.'; }
  finally {
    leaderboardLoading = false;
    const again = leaderboardRefreshDue;
    leaderboardRefreshDue = false;
    if (again && view === 'journey') void refreshLeaderboard(true);
  }
}

function clearMorseData(id) {
  const active = state.activeId === id;
  const others = state.profiles.filter(p => p.id !== id);
  const next = active ? newState() : {...state,profiles:[]};
  next.profiles.push(...others);
  storage.eraseLearner(id, next);
  learnerStations.get(id)?.dispose();
  learnerStations.delete(id);
  state = next;
  if (!active) { renderSavedProgress(); return; }
  leavingErasedLearner = true;
  try { storage.setItem(CALLSIGN_INTRO_KEY,'pending'); } catch { /* The fresh learner can still open. */ }
  document.cookie = `${learnerCookie}=${next.activeId}; Path=/; Max-Age=31536000; SameSite=Strict${location.protocol === 'https:' ? '; Secure' : ''}`;
  if (shack?.active) shack.leave();
  history.replaceState(null, '', '#practice');
  location.reload();
}

function renderSyncIndicator(status) {
  const button = $('open-progress');
  if (retiredMacLearner()) {
    delete button.dataset.sync;
    button.title = 'Saved progress · on this Mac only';
    button.setAttribute('aria-label',button.title);
    return;
  }
  const linked = status.connected || !!storage.row().private;
  const synced = linked && service.privateSync && navigator.onLine !== false && !storage.failed && status.synced && !status.error && !status.waiting;
  const row=storage.row(), pending=service.callsignPractice && profile().leaderboard && (row.scores.length || row.visibilityQueue?.length);
  if (linked || pending) button.dataset.sync = synced && !pending ? 'synced' : 'pending';
  else delete button.dataset.sync;
  let label = linked ? 'Saved progress · ' + (synced ? 'Private progress synced' : 'Private progress not synced') : 'Saved progress';
  if (pending) label+=' · Leaderboard update pending';
  button.setAttribute('aria-label',label);
  button.title = label;
}

function renderDeviceSync(status) {
  renderSyncIndicator(status);
  if (retiredMacLearner()) { $('private-sync').hidden = true; return; }
  const available = service.privateSync;
  const linkUnavailable = !available && (status.connected || !!deviceSync?.meta());
  $('private-sync').hidden = !available && !linkUnavailable;
  const syncMessage = linkUnavailable ? 'Website unavailable · saved on this device' : status.message;
  if ($('sync-status').textContent !== syncMessage) $('sync-status').textContent = syncMessage;
  const linked = available && status.connected && !status.waiting;
  $('station-recovery').disabled = !linked || recoveryBusy;
  $('pair-entry').hidden = !available;
  $('pair-devices').textContent = linked ? 'Pair another device' : 'Enable private sync';
  const prompt = linked && recoveryPrompt;
  $('recovery-settings').classList.toggle('is-prompt',prompt);
  $('recovery-later').hidden = !prompt;
  $('recovery-heading').textContent = prompt ? 'Save a recovery code' : 'Recovery code';
  $('recovery-help').textContent = status.waiting ? 'Approve the pairing on your other device before generating a recovery code.' : prompt ? 'Private sync is enabled. Generate a code and save it somewhere private so you can restore your progress. A new code replaces any earlier one.' : linked ? 'Generating a new code replaces your previous one.' : 'Enable private sync to generate a recovery code.';
  if (!linked) clearRecoveryCode();
  let description;
  if (linkUnavailable) description = 'Morse will check again when the website is available.';
  else if (linked && status.localPlaybackOnly) description = 'Your pause before grading is saved on this device.';
  else if (linked) description = 'Only progress that has reached the website can be recovered.';
  else if (service.accounts) description = 'Sign in to recover progress, or register to start syncing this learner.';
  else if (mac) description = 'On the website, open Saved progress, enable private sync, then choose Pair another device. Paste the link here and approve the matching code on the website.';
  else description = 'Enable private sync here, then choose Pair another device. Only progress that has reached the website can be recovered.';
  $('sync-description').textContent = description;
  renderListingStatus();

  $('sync-status').dataset.error = String(!!status.error);
  const devices = status.devices || [];
  const deviceKey = JSON.stringify(status.connected ? devices : []);
  $('sync-devices').hidden = !status.connected;
  if (deviceKey !== pairingDevicesKey) {
    pairingDevicesKey = deviceKey;
    $('sync-devices').innerHTML = status.connected ? devices.map(d => `<li><span>${escape(d.label)}${d.current ? ' · this device' : ''}</span><button type="button" class="text-button" data-disconnect="${escape(d.id)}">Disconnect</button></li>`).join('') : '';
  }
  const claim = status.invite?.claim;
  $('pair-approval').hidden = !claim;
  $('pair-waiting').hidden = !status.waiting;
  if (status.waiting) $('pair-waiting-code').textContent = status.waiting.code;
  if (claim) {
    $('pair-request-title').textContent = `${status.invite.label} wants to connect`;
    $('pair-approval-code').textContent = status.invite.code;
    const mine = localLifetimeXP(profile()), theirs = status.invite.xp;
    $('pair-score-choice').textContent = `This device has ${mine} coins. The other has ${theirs} coins. Both original profiles are retained. New work is combined. Old counters without result IDs can overlap.`;
  }
  if (pairingOffer && (!status.invite || status.invite.expiresAt <= Date.now())) {
    pairingOffer = null;
    $('pair-offer').hidden = true;
    $('pair-qr').replaceChildren();
    $('pair-link').value = '';
  }
  $('pair-devices').hidden = !available || (service.accounts && !linked) || !!pairingOffer || !!claim || !!status.waiting || !!pairingInvitation;
  $('pair-incoming').hidden = !available || !pairingInvitation;
}

function deviceLabel() {
  return /iPhone/i.test(navigator.userAgent) ? 'iPhone' : /iPad/i.test(navigator.userAgent) || /Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1 ? 'iPad' : /Android/i.test(navigator.userAgent) ? 'Android' : /Macintosh/i.test(navigator.userAgent) ? 'Mac' : /Windows/i.test(navigator.userAgent) ? 'Computer' : 'Browser';
}

async function pairingAction(button, action, onError = message => { $('pair-message').textContent=message; }) {
  if (button.disabled) return;
  button.disabled = true;
  $('pair-message').textContent = '';
  try { await action(); }
  catch (error) { onError(error.message || 'Could not connect. Local progress is saved. Try again.'); }
  finally { button.disabled = false; }
}

function showPairQr(link) {
  const qr = qrcode(0, 'M');
  qr.addData(link, 'Byte'); qr.make();
  const size = qr.getModuleCount(), ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `-4 -4 ${size + 8} ${size + 8}`);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  let data = '';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (qr.isDark(y, x)) data += `M${x},${y}h1v1h-1z`;
  path.setAttribute('d', data); path.setAttribute('fill', '#000');
  svg.append(path); $('pair-qr').replaceChildren(svg);
}

function localProfileWithSync(current, shared, replace) {
  const next = { ...shared, ...(current.previousTiming ? { previousTiming: current.previousTiming } : {}), leaderboard: current.leaderboard, callsign: (current.id===state.activeId && registeredCall) || current.callsign || shared.callsign, sending: { ...shared.sending, settings:{...shared.sending.settings,reverse:current.sending.settings.reverse} }, id: current.id, name: current.name, settings: { ...shared.settings, volume: current.settings.volume }, pacing: current.pacing, headPacing: current.headPacing,
    sessionId: replace ? '' : current.sessionId,
    listening: { ...shared.listening, active: !replace && practiceKey(shared.settings) === practiceKey(current.settings) ? current.listening.active : null, cooldown: replace ? 0 : current.listening.cooldown },
    focus: !replace && practiceKey(shared.settings) === practiceKey(current.settings) ? current.focus : sanitizeFocus(null, shared.settings) };
  const sameMission = JSON.stringify(shared.endless) === JSON.stringify(current.endless);
  next.round = !replace && practiceKey(next.settings) === practiceKey(current.settings) && (!isEndless(next.settings) || sameMission) ? current.round : null;
  return next;
}

function acceptSyncedProfile(shared, { replace = false } = {}) {
  const returning = !linkWebsite && callsignIntroPending && !callsignIntroBusy && (shared.callsign || shared.stats.total || shared.stats.xp || shared.guidance.welcomed);
  const intro = returning ? $('callsign-intro-dialog') : null;
  // A remembered device cookie may restore a returning learner even when the
  // browser's local save was removed. Keep that station's existing choice.
  if (returning) {
    callsignIntroPending = false;
    rememberCallsignIntro();
    if (intro.open) finishDialog(intro, { returnToPractice: false });
  }
  const current = profile();
  const next = localProfileWithSync(current,shared,replace);
  stopPlayback({ save: false });
  state.profiles = state.profiles.map(p => p.id === current.id ? next : p);
  cancelProgressReset();
  persist(); render();
  if (!$$('dialog').some(d => d.open) && view === 'practice' && !showLessonGuidance()) focusAnswer({ select: next.round?.completed, fromDialog: intro });
}

function renderSoundChoice(native) {
  const p = profile(), options = previousSounds(p, acceptedSound ? null : native);
  const panel = $('sound-choice');
  panel.hidden = options.length < 2;
  const key = JSON.stringify([p.id, options, !!native]);
  if (key !== choicesKey) {
    choicesKey = key;
    $('sound-choices').replaceChildren(...options.map(({label, settings}) => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'button secondary';
      const curve = settings.curve === 'smooth' ? 'raised cosine' : settings.curve;
      button.textContent = `Use ${label} · ${settings.wpm}/${settings.farnsworth} WPM · ${settings.tone} Hz · ${settings.volume}% · ${settings.rise}/${settings.fall} ms ${curve}`;
      button.onclick = () => {
        const p = profile();
        if (choicesKey !== key) return;
        const prior = p.settings, previousTiming = p.previousTiming;
        p.settings = sanitizeSettings({ ...prior, ...settings, sendWpm:settings.wpm }); delete p.previousTiming;
        mirrorSendingSpeed(p);
        if (!persist()) {
          p.settings = prior; if (previousTiming) p.previousTiming = previousTiming;
          mirrorSendingSpeed(p); return;
        }
        acceptedSound = !!native; choicesKey = '';
        if (sender?.native) sender.migrationPending = !sender.connection.status;
        sender?.pause(); render();
      };
      return button;
    }));
  }
  return !panel.hidden;
}

function render() {
  if (view === 'shack' && !canOpenShack()) {
    history.replaceState({progressReturn:'practice'}, '', '#journey');
    changeView('journey');
    return;
  }
  if (sender) {
    const pending = renderSoundChoice(sender.connection?.status);
    if (sender.native && sender.connection?.status) sender.migrationPending = pending;
  }
  if (guidanceContext && (guidanceContext.learnerId !== profile().id || guidanceContext.key !== guidanceKey(profile().settings) || guidanceContext.focus && !profile().focus?.active)) finishLessonGuidance();
  ensureRound();
  renderHeader();
  renderControls();
  renderPractice();
  renderJourney();
  sender?.render();
  if (view === 'shack') shack?.render();
  if ($('progress-dialog').open) renderSavedProgress();
}

function stopPlayback({ interrupted = false, save = true, pauseFlow = true } = {}) {
  rewards.clear();
  clearTimeout(nextSignalTimer);
  nextSignalTimer = null;
  if (pauseFlow) continuous = false;
  celebrating = false;
  copySession = null;
  clearMorseTrace();
  const wasPlaying = playing;
  const wasRound = playingKind === 'round';
  playbackId++;
  audio.stop();
  playing = false;
  playingKind = '';
  auditionCharacter = '';
  if (wasPlaying && wasRound && profile().round && !profile().round.completed) {
    profile().round.assisted = true;
    if (save) persist();
    if (interrupted) announce('Signal paused. Press Replay to continue.');
  }
  renderAudioState();
}

async function playSound(text, settings, kind, character = '') {
  stopPlayback({ pauseFlow: !['round', 'celebration', 'review'].includes(kind) });
  const checkpoint = activeListening(profile());
  if (checkpoint && ['round', 'review', 'guidance', 'example'].includes(kind)) settings = checkpointSettings(settings, checkpoint.level);
  const token = ++playbackId;
  const learnerId = profile().id;
  const soundGuidance = guidanceContext;
  const currentRound = profile().round;
  playing = true;
  playingKind = kind;
  celebrating = kind === 'celebration';
  auditionCharacter = character;
  if (celebrating) renderPractice();
  else renderAudioState();
  try {
    const spoken = kind === 'round' && currentRound?.focus ? text : kind === 'character' && Object.hasOwn(PROSIGNS, text) ? `<${text}>` : ['round', 'review', 'guidance', 'example'].includes(kind) ? transmissionText(text, settings) : text;
    const result = await audio.play(spoken, settings, { onSchedule(plan, startsAt, elapsed) {
      if (kind === 'round' && !currentRound.completed) {
        currentRound.heardWpm = settings.wpm;
        const session = createCopySession(plan, startsAt);
        session.text = normalizeText(currentRound.draft).replaceAll(' ', '');
        session.responses = Array(session.text.length).fill(null);
        // Each listen gets fresh visual timing. The submitted first-listen
        // measurements remain separate for mastery, review and speed bonuses.
        currentRound.responseTimes = [...session.responses];
        currentRound.headCopyMs = null;
        copySession = { round: currentRound, session };
      }
      if (view === 'practice') startMorseTrace(plan, elapsed);
    } });
    if (token !== playbackId || profile().id !== learnerId) return;
    if (result.completed) finishMorseTrace();
    playing = false;
    playingKind = '';
    auditionCharacter = '';
    if (kind === 'guidance' && result.completed && soundGuidance && guidanceContext === soundGuidance) {
      if (soundGuidance.recovery) {
        if (profile().round === soundGuidance.round && rememberRecoverySound(soundGuidance.round, character, soundGuidance.recoveryState)) {
          const next = recoveryCharacter(soundGuidance.round);
          if (!next) {
            soundGuidance.round.recovery = null;
            persist();
            finishLessonGuidance({ play: true });
            return;
          }
          persist();
          if (next !== character) {
            soundGuidance.characters = [next];
            $('guidance-title').textContent = `Review ${next}`;
            renderGuidanceCharacters();
          }
        }
      } else if (!soundGuidance.focus && rememberGuidanceSound(profile(), character, soundGuidance.key)) {
        persist();
        if (soundGuidance.repetitions) {
          const next = nextGuidanceCharacter(soundGuidance);
          if (!next) { finishLessonGuidance({ play: true }); return; }
          if (next !== character) renderGuidanceCharacters();
        }
      }
    }
    if (kind === 'round' && result.completed && profile().round === currentRound) {
      currentRound.heard = true;
      persist();
      renderPractice();
      settleAnswerFocus();
      checkTypedAnswer();
    } else if (kind === 'review' && result.completed && profile().round === currentRound) {
      if (continuous) scheduleNextSignal();
      renderPractice(); settleAnswerFocus();
    } else if (kind === 'celebration' && result.completed && profile().round === currentRound) {
      if (continuous) scheduleNextSignal();
      renderPractice();
    } else renderAudioState();
  } catch (error) {
    if (token !== playbackId) return;
    playing = false;
    playingKind = '';
    auditionCharacter = '';
    celebrating = false;
    clearMorseTrace();
    if (kind === 'celebration' && continuous) scheduleNextSignal();
    else continuous = false;
    renderPractice();
    announce(error.message || 'Could not play audio. Tap Play to try again.');
  }
}

function playRound({ slower = false } = {}) {
  if (playing && playingKind === 'round' && !slower) { stopPlayback(); focusAnswer(); return; }
  const p = profile();
  if (!p.round) return;
  if (recoveryCharacter(p.round)) { showLessonGuidance(); return; }
  continuous = true;
  p.round.plays++;
  if (p.round.plays > 1 || slower) p.round.assisted = true;
  persist();
  const checkpoint = activeListening(p);
  const taught = checkpoint ? checkpointSettings(p.settings, checkpoint.level) : p.settings;
  const settings = slower ? { ...taught, wpm: Math.max(5, Math.round(taught.wpm * 0.65)), farnsworth: Math.max(1, Math.min(taught.farnsworth, Math.round(taught.farnsworth * 0.65))) } : { ...taught };
  focusAnswer();
  playSound(p.round.target, settings, 'round');
}

function playOrPause() {
  if (profile().round?.answerRevealed) { focusAnswer(); return; }
  if (nextSignalTimer !== null || playing && ['round', 'celebration', 'review'].includes(playingKind)) {
    stopPlayback();
    renderPractice();
    focusAnswer({ select: profile().round?.completed });
  } else if (profile().round?.completed) nextRound();
  else playRound();
}

function preview() {
  if (playing && playingKind === 'preview') { stopPlayback(); return; }
  const settings = profile().settings;
  playSound('PARIS', { ...settings, ...practiceSpeeds(settings,speedScope($('global-wpm'))) }, 'preview');
}

function openDialog(name) {
  cancelAnswerFocus();
  sender?.pause();
  dialogOpeners.set($(name), document.activeElement);
  stopPlayback();
  if (name === 'progress-dialog') {
    renderSavedProgress();
    if (service.accounts && !retiredMacLearner()) void accounts.refresh(true)?.catch(()=>{});
    cancelProgressReset();
    $('progress-message').textContent = '';
    deviceSync?.schedule(0);
    if (!service.accounts) void deviceSync?.observeListing().then(() => { if ($(name).open) renderSavedProgress(); }).catch(() => {});
  }
  $(name).showModal();
  if (shack?.active) shack.updateReceiver();
  if (callsignLink) renderCallsignNotice();
}

function cancelProgressReset() {
  pendingResetId = null;
  pendingResetScope = null;
  freshTarget = null;
  $('fresh-mac-confirmation').hidden = true;
  $('reset-progress-confirmation').hidden = true;
  $('reset-send-confirmation').hidden = true;
  $('delete-data-confirmation').hidden = true;
}

function markAssisted() {
  const round = profile().round;
  if (round && !round.completed) { round.assisted = true; persist(); }
}

function openChart() {
  markAssisted();
  if (!$('chart-content').children.length) {
    $('chart-content').innerHTML = [['The alphabet', LETTERS], ['Numbers', DIGITS], ['Punctuation', PUNCTUATION]].map(([title, characters]) => `<section class="chart-group"><h3>${title}</h3><div class="character-chips">${characterChips(characters)}</div></section>`).join('');
  }
  openDialog('chart-dialog');
}

function changeView(next) {
  if (!views.includes(next)) return;
  if (next === 'shack' && !canOpenShack()) next = 'journey';
  const shackNavigation = view === 'shack' || next === 'shack';
  if (next === 'journey' && view !== next) progressReturn = view;
  if (view === 'shack' && next !== view) {
    for (const id of ['shack-input-dialog','operator-profile-dialog','equipment-dialog']) if ($(id).open) closeNativeDialog($(id));
    shack?.leave();
  }
  cancelAnswerFocus();
  if (view === 'send' && next !== view) sender?.pause();
  if (next === 'send' && view !== next) sender?.preparePrompt();
  stopPlayback();
  view = next;
  if (location.hash !== `#${next}`) {
    if (shackNavigation) history.pushState({progressReturn}, '', `#${next}`);
    else history.replaceState({progressReturn}, '', `#${next}`);
  }
  else if (next === 'journey' && views.includes(history.state?.progressReturn)) progressReturn = history.state.progressReturn;
  render();
  if (next === 'send' && !document.querySelector('dialog[open]')) sender?.courses.offer(sender.stage.level);
  if (next === 'journey') { void refreshService(); refreshLeaderboard(); }
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (next === 'shack') shack?.focus();
  if (next === 'lab' && !$('sound-choice').hidden) $('sound-choice').scrollIntoView({ block:'nearest' });
  if (next === 'practice' && !showLessonGuidance()) focusAnswer({ select: profile().round?.completed });
}

function changeSettings(updates, mode = 'rx') {
  stopPlayback();
  const p = profile();
  if ($('activity-dialog').open && $('listen-activity').value === 'custom' && p.settings.lesson === 'starter' && updates.content === 'groups') {
    updates = { ...updates, lesson:'custom', custom:alphabetFor(p.settings) };
  }
  if (updates.track === 'endless' && !p.endless.unlocked) { announce(`Finish level 400 to unlock endless radio.`); return; }
  if (Object.hasOwn(updates, 'visualSupport')) updates = { ...updates, showMorse: updates.visualSupport !== 'off' };
  if (Object.hasOwn(updates, 'courseLevel') || Object.hasOwn(updates, 'courseCount')) updates = { ...updates, track: 'course' };
  const oldKey = practiceKey(p.settings);
  const previousSettings = p.settings;
  const soundOnly = Object.keys(updates).every(key=>soundFields.includes(key));
  const before = sender?.busy && !sender.playing ? sender.settings : null;
  updates = speedEdit(p.settings, updates, mode);
  const previous = p.round?.target || '';
  const courseChanged = Object.hasOwn(updates, 'courseCount') && Number(updates.courseCount) !== p.settings.courseCount;
  // Moving the quick copy slider sets a manual goal. Keep that goal when the
  // learner switches back to Adaptive, which then calibrates on fresh answers.
  if (Object.hasOwn(updates, 'recallSeconds')) updates = { ...updates, timingMode: 'fixed' };
  if (updates.timingMode === 'adaptive' && p.settings.timingMode === 'fixed') p[p.settings.copyMode === 'head' ? 'headPacing' : 'pacing'] = sanitizePacing(null, p.settings.recallSeconds);
  const audioAlphabet = isGrowingCourse(p.settings) && courseStage(p.settings.courseLevel).audioAlphabet;
  p.settings = sanitizeSettings({ ...p.settings, ...updates, ...(courseChanged ? { courseLevel: audioAlphabet ? earCourseLevelFor(Number(updates.courseCount)) : courseLevelFor(Number(updates.courseCount), 1) } : {}) });
  mirrorSendingSpeed(p);
  if (before && (sender.settings.wpm !== before.wpm || sender.settings.farnsworth !== before.farnsworth ||
      sharedSoundFields.some(key => p.settings[key] !== previousSettings[key]))) {
    sender.pauseInput('Sound settings changed. Send the answer again.');
  }
  if (view !== 'practice' && soundOnly) {
    persist(); renderControls(); sender?.render(); return;
  }
  const hadFocus = !!p.focus?.active;
  p.focus = sanitizeFocus(p.focus, p.settings);
  const hadListening = !!p.listening.active;
  p.listening = sanitizeListening(p.listening, p.settings);
  if (practiceKey(p.settings) !== oldKey || hadFocus && !p.focus.active || hadListening && !p.listening.active) {
    p.round = null;
    ensureRound(previous);
  } else if (p.round?.plays && !p.round.completed) p.round.assisted = true;
  persist();
  render();
  if (view === 'practice' && !$('activity-dialog').open) showLessonGuidance();
}

function nextRound({ skipped = false, draft = '' } = {}) {
  stopPlayback();
  composing = false;
  const p = profile();
  const previous = p.round?.target || '';
  if (skipped && p.round && !p.round.completed) completeListening(p);
  const next = nextPracticeStep(p);
  const sourceLevel = p.settings.courseLevel;
  const leavingListening = p.round?.byEar && (p.round.byEarComplete || p.round.byEarDeferred);
  if (leavingListening) leaveListening(p);
  if (isEndless(p.settings) && p.round?.completed) nextRadioStep(p.endless);
  if (next) {
    p.settings = sanitizeSettings({ ...p.settings, ...next });
    queueListening(p, sourceLevel);
  } else if (p.focus?.active && !focusPhase(p.focus.active)) {
    endFocus(p);
  } else if (!p.round?.focus && !p.round?.byEar && !p.listening.active && (p.round?.firstGuess || p.round?.typedReviewed?.length) && (p.round.firstResponseTimes !== null || p.round.typedReviewed?.length) && (!gradeAnswer(p.round.target, p.round.firstGuess || '').correct || p.round.mistakes?.some(Boolean))) {
    beginFocus(p);
  }
  if (!p.focus?.active && !p.listening.active && !leavingListening) beginListening(p);
  p.round = null;
  ensureRound(previous);
  if (p.round) p.round.draft = next || p.round.focus || p.round.byEar ? '' : draft;
  if (guidanceContext?.focus && !p.focus?.active) finishLessonGuidance();
  persist();
  render();
  if (showLessonGuidance()) return;
  focusAnswer();
  if (p.round) playRound();
}

function checkAnswer(event) {
  event?.preventDefault();
  const p = profile();
  const round = p.round;
  if (!round || round.answerRevealed) return;
  if (playingKind === 'review') { focusAnswer(); return; }
  if (recoveryCharacter(round)) { showLessonGuidance(); return; }
  if (round.completed) { nextRound(); return; }
  if (playing) { focusAnswer(); return; }
  if (!round.heard) { playRound(); return; }
  const answer = normalizeText($('answer').value);
  if (!answer) { playRound(); return; }
  round.draft = answer;
  if (round.firstGuess === null) round.firstResponseTimes = round.heard && round.plays === 1 && !round.assisted ? copyResponses(round) : null;
  round.attempts++;
  round.firstGuess ??= answer;
  recordFirstReview(p);
  round.lastGuess = answer;
  const result = gradeAnswer(round.target, answer);
  let celebrate = false;
  let earned = [];
  if (result.correct) {
    const finished = completeListening(p, { solved: true });
    earned = BADGES.filter(b => finished.badges.includes(b.id));
    continuous = true;
    celebrate = finished.byEarComplete || finished.focusComplete || finished.promoted || nextPracticeStep(p) !== null;
    if (celebrate) {
      const checkpoint = activeListening(p);
      const salute = chooseSalute(checkpoint ? checkpointSettings(p.settings, checkpoint.level) : p.settings, p.stats.lastSalute, { milestone: !checkpoint });
      round.saluteId = salute.id;
      p.stats.lastSalute = salute.id;
    }
    if (!celebrate) scheduleNextSignal();
  } else {
    recordSessionAnswer(p, { correct: false });
    round.draft = '';
    if (round.byEar) {
      completeListening(p);
      round.visualRevealed = true;
      continuous = true;
    } else if (!focusCardOpen()) beginRecovery(round, result, round.focus ? { ...p.settings, lesson: 'custom' } : p.settings);
  }
  persist();
  renderPractice();
  if (view === 'journey') renderJourney();
  focusAnswer({ select: round.completed });
  if (celebrate) playSound(saluteForId(round.saluteId, p.settings).text, { ...p.settings }, 'celebration');
  else if (round.byEar && round.completed && !round.solved) playSound(round.target, checkpointSettings(p.settings, activeListening(p).level), 'review');
  else if (!round.completed && !showLessonGuidance()) playRound();
  if (celebrate || earned.length) {
    const kind = celebrate ? round.focusComplete || round.byEarComplete ? 'focus' : 'level' : 'badge';
    const title = celebrate ? round.byEarComplete ? 'Copied by ear' : round.focusComplete ? 'Focus complete' : isEndless(p.settings) ? `Paragon ${p.endless.rank}` : `Level ${levelNumber(p.settings)} mastered` : earned[0].title;
    const detail = celebrate ? earned.length ? `+ ${earned.map(b => b.title).join(' · ')}` : `+${round.awarded} coins · ${round.focusComplete || round.byEarComplete ? 'Back to your course' : 'Next level coming up'}` : earned.length > 1 ? earned.slice(1).map(b => b.title).join(' · ') : earned[0].description;
    rewards.show({ kind, title, detail, icon: celebrate ? 'spark' : earned[0].icon, badges: earned });
  }
}

$('lab-lesson').innerHTML = LESSONS.filter(lesson => lesson.id !== 'koch').map(lesson =>
  `<option value="${lesson.id}">${lesson.id === 'starter' ? 'Current course letters' : lesson.name}</option>`).join('');
$('listen-activity').addEventListener('change', event => {
  const activity = event.target.value, settings = profile().settings;
  if (activity === 'guided' || activity === 'endless') changeSettings({ track: activity === 'endless' ? 'endless' : 'course', lesson: 'starter', content: 'groups' });
  else if (activity === 'koch') changeSettings({ track: 'course', lesson: 'koch', content: 'groups' });
  else changeSettings({ track: 'course', lesson: ['starter', 'koch'].includes(settings.lesson) ? 'letters' : settings.lesson });
});
$('lab-level').innerHTML = Array.from({ length: 10 }, (_, i) => `<option value="${i + 1}">${i + 1} character${i ? 's' : ''}</option>`).join('');
{
  const picker = $('lab-course-level');
  let group;
  for (let level=1; level<=COURSE_LEVELS; level++) {
    const chapter=rxChapter(level);
    if (group?.label!==chapter) {
      group=document.createElement('optgroup'); group.label=chapter; picker.append(group);
    }
    const stage=courseStage(level);
    group.append(new Option(`${level} · ${stage.label}${listeningCheckpoint(level) ? ' · By ear follows' : ''}`,level));
  }
}

document.addEventListener('click', event => {
  const modeButton = event.target.closest('[data-speed-mode]');
  if (modeButton) {
    if (playingKind === 'preview') stopPlayback();
    $('practice-sound').dataset.speedScope = modeButton.dataset.speedMode;
    for (const button of $$('[data-speed-mode]')) button.setAttribute('aria-pressed',String(button === modeButton));
    return renderControls();
  }
  const link = event.target.closest('.speed-link');
  if (link) {
    const mode = speedScope(link);
    return changeSettings({linkSpeeds: !practiceSpeeds(profile().settings,mode).linkSpeeds},mode);
  }
  const viewButton = event.target.closest('button[data-view]');
  if (viewButton) changeView(viewButton.dataset.view);
  if (event.target.closest('#shack-station')) return;
  const closeButton = event.target.closest('[data-close]');
  if (closeButton) {
    finishDialog($(closeButton.dataset.close));
  }
  const level = event.target.closest('[data-level]');
  if (level) {
    changeSettings({ [isGrowingCourse(profile().settings) ? 'courseLevel' : 'level']: Number(level.dataset.level) });
    focusAnswer();
    announce(`Level ${levelNumber(profile().settings)}. Your next signal is ready.`);
  }
  const character = event.target.closest('[data-character]');
  if (character) {
    markAssisted();
    focusAnswer();
    playSound(character.dataset.character, { ...profile().settings }, 'character', character.dataset.character);
  }
  const example = event.target.closest('[data-course-example]');
  if (example && $('guidance-dialog').open) playSound(example.dataset.courseExample, { ...profile().settings }, 'example', example.dataset.courseExample);
  const guidedCharacter = event.target.closest('[data-guidance-character]');
  if (guidedCharacter && $('guidance-dialog').open) {
    if (guidanceContext?.repetitions) $('guidance-answer').focus({ preventScroll: true });
    else {
      const character = guidedCharacter.dataset.guidanceCharacter;
      playSound(character, { ...profile().settings }, 'guidance', character);
    }
  }
  const envelope = event.target.closest('[data-envelope]');
  if (envelope) { const ms = { crisp: 2, balanced: 5, soft: 10 }[envelope.dataset.envelope]; changeSettings({ rise: ms, fall: ms, curve: 'smooth' }); }
});

document.addEventListener('input', event => {
  const control = event.target.closest('[data-setting]');
  if (!control) return;
  const key = control.dataset.setting;
  if (control.type === 'range' && soundFields.includes(key)) {
    const mode = speedScope(control);
    const preview = (name, value, unit) => {
      for (const output of document.querySelectorAll(`[data-value="${name}"]`)) {
        if (!speedFields.includes(name) || speedScope(output) === mode) output.textContent = value;
      }
      paintRotary(control);
      control.setAttribute('aria-valuetext', `${value} ${unit}`);
    };
    if ((key === 'wpm' || key === 'farnsworth') && practiceSpeeds(profile().settings,mode).linkSpeeds) {
      for (const range of $$('input[data-setting="wpm"],input[data-setting="farnsworth"]')) {
        if (speedScope(range) !== mode) continue;
        range.value = control.value;
        paintRotary(range);
        range.setAttribute('aria-valuetext', control.value + ' words per minute');
      }
      preview(key === 'wpm' ? 'farnsworth' : 'wpm', control.value, 'words per minute');
    }
    preview(key,control.value,({wpm:'words per minute',sendWpm:'words per minute',farnsworth:'words per minute',tone:'hertz',volume:'percent'})[key] || 'milliseconds');
    return;
  }
  if (key === 'custom') return; // Apply a custom alphabet on change, after typing.
  const value = control.type === 'checkbox' ? control.checked : control.type === 'range' || ['level', 'courseLevel'].includes(key) ? Number(control.value) : control.value;
  if (key === 'showMorse') {
    const p = profile(), round = p.round;
    if (round && (round.byEar || courseByEar(p) || p.settings.visualSupport === 'auto' && round.visualPhase !== 'live')) {
      round.visualRevealed = value;
      round.visualHidden = !value;
      if (value && !round.completed) {
        round.visualUsed = true;
        if (round.byEar || courseByEar(p) || p.settings.copyMode === 'head') round.assisted = true;
      }
      persist(); renderMorseVisibility(); renderCopyPace(); focusAnswer();
      return;
    }
    profile().settings.showMorse = value;
    profile().settings.visualSupport = value ? profile().settings.visualSupport === 'auto' ? 'auto' : 'always' : 'off';
    if (profile().round) profile().round.earOnly = !value;
    if (value && profile().settings.copyMode === 'head') markAssisted();
    persist();
    renderMorseVisibility();
    focusAnswer();
    return;
  }
  changeSettings({ [key]: value });
});

document.addEventListener('change', event => {
  const control = event.target.closest('input[type="range"][data-setting]');
  if (control && soundFields.includes(control.dataset.setting)) changeSettings({[control.dataset.setting]: Number(control.value)},speedScope(control));
});

$('lab-custom').addEventListener('change', event => {
  const characters = supportedCharacters(event.target.value);
  if (!characters) { event.target.value = profile().settings.custom; announce('Choose at least one supported character.'); return; }
  const rejected = [...new Set(normalizeText(event.target.value).replaceAll(' ', ''))].filter(c => !Object.hasOwn(MORSE, c));
  changeSettings({ custom: characters });
  event.target.value = characters;
  if (rejected.length) announce(`Kept supported characters. Unavailable: ${rejected.join(' ')}`);
});

$('answer').addEventListener('input', event => {
  pendingAnswerKey = null;
  const round = profile().round;
  if (!round) return;
  if (profile().settings.copyMode === 'head' && playing && playingKind === 'round' && !round.completed) {
    event.target.value = round.draft;
    return;
  }
  if (round.completed) {
    if (round.answerRevealed || celebrating || playingKind === 'review') {
      event.target.value = '';
      if (!round.answerRevealed) focusAnswer();
      return;
    }
    if (normalizeText(event.target.value)) nextRound({ draft: event.target.value });
    return;
  }
  if (copySession?.round === round) {
    round.responseTimes = recordCopyInput(copySession.session, event.target.value, performance.now());
    if (round.firstGuess === null && round.plays === 1 && !round.assisted && copySession.session.mistakes.some(Boolean)) round.mistakes = copySession.session.mistakes;
    recordTypedMistakes(profile());
    round.headCopyMs = headCopyResponse(copySession.session);
  }
  round.draft = event.target.value;
  persist();
  renderCopyPace();
  // Phone keyboards may keep Latin letters in composition until Enter. A full
  // matching Morse answer is ready to check even before that composition ends.
  checkTypedAnswer();
});
$('answer').addEventListener('beforeinput', event => {
  if (profile().settings.copyMode === 'head' && playing && playingKind === 'round') { pendingAnswerKey = null; event.preventDefault(); }
});
$('answer').addEventListener('compositionstart', () => { composing = true; pendingAnswerKey = null; });
$('answer').addEventListener('compositionend', () => { composing = false; setTimeout(checkTypedAnswer, 0); });
$('answer-form').addEventListener('submit', checkAnswer);
$('play-signal').addEventListener('click', playOrPause);
$('copy-pace').addEventListener('click', () => {
  $('timing-popup-body').append($('response-timing-controls'));
  openDialog('timing-dialog');
  $('lab-timing-mode').focus({preventScroll:true});
});
$('timing-dialog').addEventListener('close', () => {
  if (!$('timing-dialog').open) $('settings-timing').append($('response-timing-controls'));
});
$('rx-level').addEventListener('change', event => {
  changeSettings({[isGrowingCourse(profile().settings) ? 'courseLevel' : 'level']:Number(event.target.value)});
});
$('mastery-info').addEventListener('click', () => {
  if (profile().focus?.active) { showLessonGuidance({ reference: true }); return; }
  if (isEndless(profile().settings)) {
    $('radio-progress').textContent = `Paragon ${profile().endless.rank} · ${profile().endless.xp}/${rankGoal(profile().endless.rank)} coins · ${profile().endless.contacts} completed contacts`;
    openDialog('radio-dialog');
    $('radio-done').focus({ preventScroll: true });
    return;
  }
  openDialog('mastery-dialog');
  renderMasteryExplanation();
  $('mastery-done').focus({ preventScroll: true });
});
function returnToCourse({ fromDialog = null } = {}) {
  const p = profile();
  if (p.listening.active) {
    stopPlayback();
    leaveListening(p); p.round = null;
    ensureRound(); persist(); render();
    if (!showLessonGuidance()) { focusAnswer(); playRound(); }
    return;
  }
  if (!p.focus?.active) return;
  if (focusCardOpen()) fromDialog = $('guidance-dialog');
  if (fromDialog) finishLessonGuidance();
  stopPlayback();
  if (p.round && !p.round.completed) completeListening(p);
  endFocus(p); p.round = null;
  ensureRound(); persist(); render(); focusAnswer({ fromDialog });
  if (!showLessonGuidance()) playRound();
}
$('return-course').addEventListener('click', () => returnToCourse());
$('skip-button').addEventListener('click', () => {
  const round = profile().round;
  if (!round) return;
  stopPlayback();
  completeListening(profile());
  persist();
  render();
  focusAnswer({ select: true });
});
$('hint-button').addEventListener('click', () => {
  const round = profile().round;
  if (!round) return;
  stopPlayback();
  round.hintOpen = !round.hintOpen;
  round.assisted = true;
  persist();
  renderPractice();
  focusAnswer();
});
$('chart-button').addEventListener('click', openChart);
$('learn-letters').addEventListener('click', () => showLessonGuidance({ reference: true }));
$('slower-button').addEventListener('click', () => playRound({ slower: true }));
$('reveal-button').addEventListener('click', () => {
  stopPlayback();
  const p = profile();
  if (!p.round || p.round.completed) return;
  cancelAnswerFocus();
  p.round.assisted = true;
  p.round.answerRevealed = true;
  completeListening(p);
  persist();
  render();
  $('revealed-continue').focus({preventScroll:true});
});
$('revealed-continue').addEventListener('click', () => {
  if (profile().round?.answerRevealed) nextRound();
});
$('lab-test').addEventListener('click', preview);
$('choose-lesson').addEventListener('click', () => openDialog('activity-dialog'));
$('fix-lesson').addEventListener('click', () => openDialog('activity-dialog'));
$('reset-audio').addEventListener('click', () => { changeSettings({ rise: DEFAULT_SETTINGS.rise, fall: DEFAULT_SETTINGS.fall, curve: DEFAULT_SETTINGS.curve }); announce('Tone envelope reset.'); });
setupRotary(document);
$('skip-briefing').onclick = () => {
  const p = profile(); p.guidance.welcomed = true;
  const key = guidanceKey(p.settings);
  if (!p.guidance.seen.includes(key)) p.guidance.seen.push(key);
  $('skip-callsign').click(); persist();
};
const themeDialogObserver = new MutationObserver(records => {
  if (state.theme === 'black' && records.some(record=>record.target.matches('dialog'))) placeThemeButton();
});
themeDialogObserver.observe(document.body, {subtree:true, attributes:true, attributeFilter:['open']});
$('theme-toggle').addEventListener('click', () => { state.theme = ({dark:'darker', darker:'black', black:'dark'})[state.theme]; persist(); renderHeader(); });
$('open-progress').addEventListener('click', () => { openDialog('progress-dialog'); void refreshService(); });
$('open-help').addEventListener('click', () => openDialog('help-dialog'));
$('practice-weak').addEventListener('click', () => {
  const weak = weakCharacters();
  if (!weak.length) return;
  if (beginFocus(profile(), weak.map(([c]) => c).join(''))) {
    stopPlayback(); profile().round = null; ensureRound(); persist(); changeView('practice');
    return;
  }
  changeSettings({ lesson: 'custom', custom: weak.map(([c]) => c).join(''), content: 'groups', level: 1 });
  changeView('practice');
  announce('Character review selected.');
});

$('reset-progress').addEventListener('click', () => {
  cancelProgressReset();
  $('progress-message').textContent = '';
  pendingResetId = profile().id;
  pendingResetScope = 'listen';
  $('reset-progress-confirmation').hidden = false;
  $('cancel-reset-progress').focus();
});
$('cancel-reset-progress').addEventListener('click', () => {
  cancelProgressReset();
  $('reset-progress').focus({ preventScroll: true });
});
$('confirm-reset-progress').addEventListener('click', () => {
  applyProgressReset('listen');
});
$('reset-send-progress').addEventListener('click', () => {
  cancelProgressReset();
  $('progress-message').textContent = '';
  pendingResetId = profile().id; pendingResetScope = 'send';
  $('reset-send-confirmation').hidden = false;
  $('cancel-reset-send').focus({ preventScroll: true });
});
$('cancel-reset-send').addEventListener('click', () => { cancelProgressReset(); $('reset-send-progress').focus({ preventScroll: true }); });
$('confirm-reset-send').addEventListener('click', () => applyProgressReset('send'));
function applyProgressReset(scope) {
  if (pendingResetId !== profile().id || pendingResetScope !== scope) { cancelProgressReset(); return; }
  const learner = scope === 'send' ? resetSendingProgress(profile()) : resetListeningProgress(profile());
  if (scope === 'listen') ensureRound('', learner);
  const resetState = { ...state, profiles: state.profiles.map(p => p.id === learner.id ? learner : p) };
  // Keep the current learner cookie: the learner's identity has not changed.
  try { storage.atomic(()=>{ if (!saveState(storage,resetState)) throw Error(); deviceSync?.replace(scope === 'send' ? 'reset-send' : 'reset-listen'); }); } catch {
    $('progress-message').textContent = 'Could not save the reset. Your progress was kept. Try again when local storage is available.';
    return;
  }
  stopPlayback({ save: false });
  state = resetState;
  composing = false;
  cancelProgressReset();
  $('progress-message').textContent = '';
  finishDialog($('progress-dialog'), { returnToPractice: false });
  changeView(scope === 'send' ? 'send' : 'practice');
}
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('guidance-continue').addEventListener('click', continueLessonGuidance);
$('guidance-close').addEventListener('click', () => finishDialog($('guidance-dialog')));
$('guidance-skip').addEventListener('click', () => finishLessonGuidance({ play: true }));
$('guidance-dialog').addEventListener('keydown', event => {
  if (focusCardOpen()) return;
  if (guidanceContext?.repetitions) {
    if (event.key === 'Enter' || event.repeat) { event.preventDefault(); event.stopPropagation(); }
    // A phone may keep the same composition open across multiple key presses.
    // A fresh key can start the next listen; a delayed commit alone cannot.
    else if (!playing) lessonCompositionAccepted = false;
    return;
  }
  if (event.key !== 'Enter' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) continueLessonGuidance();
});
$('guidance-answer').addEventListener('input', typeLessonLetter);
$('guidance-answer').addEventListener('paste', () => { if (!playing && !lessonComposing) lessonCompositionAccepted = false; });
$('guidance-answer').addEventListener('compositionstart', () => { lessonComposing = true; lessonCompositionAccepted = false; });
$('guidance-answer').addEventListener('compositionend', event => {
  lessonComposing = false;
  if (lessonCompositionAccepted) $('guidance-answer').value = '';
  else typeLessonLetter(event);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Tab') cancelAnswerFocus();
  const inDialog = blockingPracticeDialog();
  if (inDialog || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  const typingKey = event.key.length === 1 || ['Backspace', 'Delete'].includes(event.key);
  pendingAnswerKey = event.target === $('answer') && answerFocus && typingKey && !event.isComposing && !composing ? {
    code: event.code, key: event.key, learnerId: profile().id, round: profile().round,
    value: $('answer').value, start: $('answer').selectionStart, end: $('answer').selectionEnd,
  } : null;
  // A key can arrive before the browser's queued close/focus events. Preserve
  // that first keystroke instead of dropping it on the document or old opener.
  if (view === 'practice' && profile().round && event.target !== $('answer') && canReturnAnswerFocus(event.target) && !event.isComposing && !composing) {
    if (typingKey) {
      event.preventDefault();
      focusAnswer();
      writeAnswerKey(event.key);
      return;
    }
    if (event.key === 'Enter') { event.preventDefault(); focusAnswer(); checkAnswer(); return; }
  }
  if (event.key === 'Enter' && event.target === $('answer') && view === 'practice') {
    event.preventDefault(); composing = false; checkAnswer(); return;
  }
  if (event.isComposing || composing) return;
  if (event.key === 'Escape' && view === 'practice') {
    event.preventDefault();
    if (profile().focus?.active) returnToCourse();
    else { stopPlayback(); renderPractice(); focusAnswer({ select: profile().round?.completed }); }
    return;
  }
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName);
  if (event.code === 'Space' && !typing && event.target.tagName !== 'BUTTON' && view === 'practice') {
    event.preventDefault(); playOrPause();
  }
  if (event.key === 'Enter' && view === 'practice' && profile().round?.completed && !typing && event.target.tagName !== 'BUTTON') {
    event.preventDefault(); nextRound();
  }
});
document.addEventListener('keyup', event => {
  const key = pendingAnswerKey;
  if (!key || event.code !== key.code) return;
  pendingAnswerKey = null;
  const input = $('answer');
  if (!answerFocus || event.isComposing || composing || view !== 'practice' || document.hidden || blockingPracticeDialog() ||
      profile().id !== key.learnerId || profile().round !== key.round || input.value !== key.value || !canReturnAnswerFocus()) return;
  // Chromium can deliver keydown/keypress to the focused field after a modal
  // closes but omit the native editing/input event. Recover only that missing
  // edit; normal typing and IME input already cleared pendingAnswerKey.
  input.blur();
  focusAnswer();
  writeAnswerKey(key.key, key.start, key.end);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (playing || continuous || nextSignalTimer !== null) stopPlayback({ interrupted: true });
    audio.release();
  }
  if (!document.hidden) { renderPractice(); showShackIntro(); showLessonGuidance(); }
});
document.addEventListener('focusin', event => {
  queueKeyboardLayout();
  if (event.target === $('answer') && !answerFocus) focusAnswer();
});
document.addEventListener('focusout', () => {
  queueKeyboardLayout();
  queueAnswerFocus();
});
document.addEventListener('pointerdown', event => {
  if (event.target.closest('dialog,button,a,input,textarea,select,summary,[tabindex]:not([tabindex="-1"]),[contenteditable]:not([contenteditable="false"])') && event.target !== $('answer')) cancelAnswerFocus();
  else if (view === 'practice' && !blockingPracticeDialog()) {
    answerFocus = { learnerId: profile().id, fromDialog: null, opener: null };
    queueAnswerFocus();
  }
});
window.addEventListener('focus', settleAnswerFocus);
window.addEventListener('resize', queueKeyboardLayout);
window.visualViewport?.addEventListener('resize', queueKeyboardLayout);
window.visualViewport?.addEventListener('scroll', queueKeyboardLayout);
new ResizeObserver(fitMorseTrace).observe($('live-morse'));
if (window.morseMac) window.addEventListener('morse-save-before-update', event => { event.detail.saved = persist(); });
window.addEventListener('pagehide', () => { stopPlayback(); audio.release(); persist(); });
window.addEventListener('storage', event => {
  if (event.key !== STORAGE_KEY || !event.newValue) return;
  try {
    if (window.morseMac) return;
    const updated = importState(storage.external(event.newValue), { newSessionOwner: false });
    const current = profile(), incoming = updated.profiles.find(p => p.id === updated.activeId);
    if (updated.activeId !== current.id) { leavingErasedLearner = true; location.reload(); return; }
    if (incoming?.id === current.id) incoming.sessionId = incoming.stats.sessions.some(row => row.id === current.sessionId) ? current.sessionId : '';
    cancelProgressReset();
    stopPlayback({ save: false });
    guidanceContext = null;
    restorePracticeWorkspace();
    cancelAnswerFocus();
    closeNativeDialog($('guidance-dialog'));
    state = updated;
    resumeStations();
    deviceSync?.changed();
    render();
    showLessonGuidance();
    announce('Progress updated from another tab.');
  } catch { /* Keep the current valid state if another tab wrote invalid data. */ }
});
$$('dialog').forEach(dialog => {
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (dialog === $('guidance-dialog') && profile().focus?.active) returnToCourse({ fromDialog: dialog });
    else finishDialog(dialog);
  });
  dialog.addEventListener('close', () => {
    // A band refresh during any modal can suspend both the receiver and keyer.
    // Resume on the last close, even if the band stays completely quiet.
    if (shack?.active && !document.querySelector('dialog[open]')) {
      shack.updateReceiver();
      shack.scheduleBeacon();
    }
    if (view === 'send') sender?.scheduleReview();
    if (pendingShackIntro) queueMicrotask(showShackIntro);
    const handled = handledDialogCloses.get(dialog) || 0;
    if (handled) {
      handledDialogCloses.set(dialog, handled - 1);
    } else if (!dialog.open) {
      finishDialog(dialog);
    }
  });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) {
      finishDialog(dialog);
    }
  });
});
window.addEventListener('hashchange', () => {
  const invitation = /^#pair=([A-Za-z0-9_-]{43})$/.exec(location.hash)?.[1];
  if (invitation) {
    pairingInvitation = invitation;
    history.replaceState(null, '', '#practice');
    $$('dialog').filter(d => d.open).forEach(d => finishDialog(d, { returnToPractice: false }));
    openDialog('progress-dialog');
    renderDeviceSync(deviceSync.status);
    return;
  }
  const next = location.hash.slice(1);
  if (views.includes(next)) changeView(next);
  else if (!next) changeView('practice');
});

sender = new SendingUI({ getProfile: profile, persist, activitySource: () => ({ stream: storage.row().stream ||= crypto.randomUUID(), day: localDay() }), soundChoice: renderSoundChoice, inputSettingsOpen: () => view === 'lab' || $('shack-input-dialog').open, active: () => view === 'send' || view === 'shack' && !!sender?.keyTarget, onEarn: (xp,id) => { storage.result(profile(),'send',xp,id); profile().stats.xp = Math.min(1e9, profile().stats.xp + xp); } });
ensureRound();
const initialView = location.hash.slice(1);
if (views.includes(initialView)) view = initialView;
if (view === 'journey' && views.includes(history.state?.progressReturn)) progressReturn = history.state.progressReturn;
shack = new ShackUI({root:$('shack-station'), profile, xp:p=>storage.scoreTotal(p), persist, sender, go:changeView,
  applySound:changeSettings, openInputs:showShackInputs, openProfile:()=>showOperator(),
  badges:p=>[...collectedBadges(p),...earnedSendBadges(p.sending)],
  exchange:(action,body)=>stationFor(profile().id).exchange('shack/'+action,body),
  award:() => { if (certify(profile())) { persist(); announce('A–Z and 0–9 copied and sent · 300 coins'); } }
});
render();
function stationFor(id) {
  if (learnerStations.has(id)) return learnerStations.get(id);
  const local = () => state.profiles.find(p => p.id === id);
  const station = new Station({
    mac, canPublish: () => service.scores && !retiredMacLearner(id), canSync: () => service.privateSync && !retiredMacLearner(id), canScoreByCallsign: () => service.callsignPractice,
    storage: storage.forLearner(id), getProfile: local,
    legacyJournal: mac || browserResetPrefix ? undefined : () => {
      if (state.profiles.length>1) {
        const original=storage.storage.getItem(STORAGE_KEY+'.before-unified-v1');
        if (!original || JSON.parse(original).activeId!==id) return undefined;
      }
      return storage.storage.getItem('morse.devices.v1');
    },
    ready: () => !!local() && (id !== state.activeId || !shack?.capturing && !playing && !continuous && !composing && !sender?.busy && !sender?.nextTimer && !$$('dialog').some(d => d.open && !['progress-dialog', 'callsign-intro-dialog'].includes(d.id) && !(d === $('guidance-dialog') && focusCardOpen()))),
    applyProfile(shared, options) {
      if (id === state.activeId) return acceptSyncedProfile(shared, options);
      const next = localProfileWithSync(local(), shared, options?.replace);
      state.profiles = state.profiles.map(p => p.id === id ? next : p);
      if (!saveState(storage,state)) throw new Error('Could not save the synced learner.');
    },
    backup: () => storage.setItem(STORAGE_KEY+'.pairing-backup.'+id, JSON.stringify(state)),
    onStatus: status => { if (state.activeId === id) renderDeviceSync(status); },
    onScoresPublished: () => {
      if (state.activeId !== id) return;
      updateShackTab();
      if (view === 'shack' && !canOpenShack()) render();
      leaderboardUpdated = 0;
      if (view === 'journey') { renderJourney(); void refreshLeaderboard(true); }
      if ($('progress-dialog').open) renderSavedProgress();
    },
    onErased: () => clearMorseData(id),
  });
  learnerStations.set(id,station);
  return station;
}
function resumeStations() {
  for (const p of state.profiles) {
    const row = storage.row(p.id);
    if (p.id === state.activeId || row.private || row.scores.length || row.needsConsent || row.visibilityQueue?.length || row.history?.decision === 'queued') stationFor(p.id).schedule(0);
  }
}
deviceSync = stationFor(state.activeId);
callsignLink = new CallsignLink(deviceSync,deviceLabel(),(callsign,share)=>saveSharing(callsign,share,false));
function renderCallsignNotice() {
  if (!service.callsignLink) return;
  const notice=$('callsign-link-notice'), incoming=callsignLink.status.incoming, pending=callsignLink.local.pending;
  const parent=$('progress-dialog').open ? $('private-sync') : $('callsign-intro-dialog').open ? $('callsign-intro-dialog') : $('callsign-notices');
  if (notice.parentElement!==parent) parent.append(notice);
  notice.hidden=!(incoming || pending && (!pending.quiet || $('progress-dialog').open) || linkMessage || linkError);
  $('callsign-approve').hidden=$('callsign-decline').hidden=!incoming;
  $('callsign-cancel').hidden=!pending || !!incoming;
  let title='',copy='';
  if (incoming) {
    title='Link '+incoming.label+' to '+incoming.call+'?';
    copy='Compare '+incoming.code+' with the code on the requesting device. Approving gives it access to your private save and combines your RX and TX levels.';
    if (incoming.sourceDevices>1) copy+=' All '+incoming.sourceDevices+' devices on the other save will share the combined progress.';
  } else if (pending) {
    title=pending.quiet ? 'Progress saved on this device' : 'Waiting for your linked device';
    copy=pending.quiet ? 'If you have a private save for '+pending.callsign+', open Saved progress on a linked device to approve the request.' : 'Open Saved progress on a linked device and approve the request for '+pending.callsign+'. You can keep practising here.';
    if (comparisonCode) copy+=' Code '+comparisonCode+'.';
  } else title=linkMessage;
  if (linkError) copy+=(copy ? ' ' : '')+linkError;
  if ($('callsign-notice-title').textContent!==title) $('callsign-notice-title').textContent=title;
  if ($('callsign-notice-copy').textContent!==copy) $('callsign-notice-copy').textContent=copy;
}
async function checkCallsignLink() {
  if (!service.callsignLink || linkProcessing || callsignIntroBusy || document.hidden) return;
  linkProcessing=true;
  try {
    const status=await callsignLink.check();
    if (linkWebsite && !linkChecked) {
      linkReady=true; linkChecked=true;
      linkIntro=!callsignLink.local.done && !pairingInvitation;
      callsignIntroPending=linkIntro;
      if (linkIntro) {
        $('intro-callsign').value=profile().callsign || status.callsign || '';
        if (hadSavedLearner) $('intro-share').checked=profile().leaderboard;
        $('intro-callsign-help').textContent='Confirm your callsign to reconnect your existing station. A linked device can approve combining your RX and TX progress.';
        if (hadSavedLearner || status.recognized) {
          $('callsign-intro-title').textContent='Confirm your callsign';
          $('callsign-intro-dialog').querySelector(':scope > p').hidden=true;
          $('skip-briefing').hidden=true;
        }
      }
      if (!showCallsignIntro()) showLessonGuidance();
    } else if (linkIntro && status.done && !callsignLink.local.pending) {
      linkIntro=false; callsignIntroPending=false;
      if ($('callsign-intro-dialog').open) finishDialog($('callsign-intro-dialog'));
    }
    const pending=callsignLink.local.pending;
    if (pending) {
      const result=await callsignLink.poll();
      linkMessage=''; linkError='';
      comparisonCode=result.code || '';
      if (result.state==='linked') linkMessage='Private progress linked. Your RX and TX levels are ready.';
      if (result.state==='closed' || result.state==='expired') linkMessage='The link request closed. You can pair a device in Saved progress.';
    }
  } catch (error) {
    if (!linkReady && linkWebsite) {
      linkReady=true; callsignIntroPending=false;
      showLessonGuidance();
    }
    if (callsignLink.local.pending) linkError=error.message;
  } finally {linkProcessing=false;renderCallsignNotice();}
}
function showLinkError(message) { linkError=message; renderCallsignNotice(); }
for (const [id,approve] of [['callsign-approve',true],['callsign-decline',false]]) {
  $(id).onclick=()=>pairingAction($(id),async()=>{
    const incoming=callsignLink.status.incoming;
    if (!incoming) return;
    await callsignLink.decide(incoming.id,approve);
    linkError=''; linkMessage=approve ? 'Link approved. The requesting device will finish syncing.' : 'Link request declined.';
    renderCallsignNotice();
  },showLinkError);
}
$('callsign-cancel').onclick=()=>pairingAction($('callsign-cancel'),async()=>{
  await callsignLink.cancel(); comparisonCode=''; linkError=''; linkMessage='Link request cancelled.'; renderCallsignNotice();
},showLinkError);
setInterval(()=>{
  if (service.callsignLink && (linkWebsite && !linkChecked || callsignLink.local.pending || callsignLink.local.skipPending || deviceSync.meta() || callsignLink.status.recognized))
    void checkCallsignLink();
},6000);
$('callsign-intro-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (callsignIntroBusy) return;
  if (service.accounts) {
    $('intro-callsign-message').textContent='Choose a sign-in method below.';
    return;
  }
  const input = $('intro-callsign'), callsign = sanitizeCallsign(input.value);
  const message = $('intro-callsign-message');
  if (!callsign) {
    message.textContent = input.value.trim() ? 'Use 2–16 letters, numbers or / for your callsign.' : 'Enter your callsign, or skip for now.';
    input.setAttribute('aria-invalid', 'true');
    input.focus({ preventScroll: true });
    return;
  }
  callsignIntroBusy = true;
  input.removeAttribute('aria-invalid');
  $('callsign-intro-form').setAttribute('aria-busy', 'true');
  $('join-leaderboard').disabled = true; $('skip-callsign').disabled = true;
  message.textContent = linkIntro ? 'Checking your callsign…' : 'Adding your station…';
  try {
    if (linkIntro) {
      const share=$('intro-share').checked;
      const result=await callsignLink.submit(callsign,share);
      linkMessage=result.state==='recognized' || result.state==='publisher' ? 'Your existing station is linked.' :
        result.state==='different' ? 'This device kept its existing private save.' :
        result.state==='public' ? 'Public station found. Your private progress stays on this device.' : '';
    } else saveSharing(callsign,$('intro-share').checked);
    identityDirty = false; leaderboardUpdated = 0;
    callsignIntroBusy = false;
    finishDialog($('callsign-intro-dialog'));
    if (callsignLink.local.pending) {
      if (callsignLink.local.pending.quiet) announce('No public station matched. Your progress is saved on this device.');
      void checkCallsignLink();
    }
  } catch (error) {
    message.textContent = ['TypeError', 'TimeoutError'].includes(error.name) ? 'Could not reach the leaderboard. Try again, or skip for now and learn offline.' : error.message || 'Could not join yet. Try again, or skip for now and learn offline.';
    input.focus({ preventScroll: true });
  } finally {
    callsignIntroBusy = false;
    $('callsign-intro-form').removeAttribute('aria-busy');
    $('join-leaderboard').disabled = false; $('skip-callsign').disabled = false;
  }
});
$('use-total-xp').addEventListener('click', () => {
  saveSharing(profile().callsign,true); renderSavedProgress();
});
$('learner-callsign').addEventListener('input', () => { identityDirty = true; });
$('list-on-leaderboard').addEventListener('change', () => {
  const p = profile(), enabled = $('list-on-leaderboard').checked;
  if (service.accounts && !registeredCall) {
    identityDirty=true;
    $('callsign-message').textContent='Sign in below to share your callsign.';
    return;
  }
  const sameCallsign = !!p.callsign && sanitizeCallsign($('learner-callsign').value) === p.callsign;
  identityDirty = !sameCallsign;
  if (enabled && !sameCallsign) {
    $('callsign-message').textContent = 'Save your callsign to show your total coins.';
    return;
  }
  try {
    saveSharing(p.callsign, enabled);
    $('callsign-message').textContent = ''; renderSavedProgress();
  } catch {
    $('list-on-leaderboard').checked = p.leaderboard;
    $('callsign-message').textContent = 'Could not save the sharing change. Try again.';
  }
});
$('save-callsign').addEventListener('click', event => pairingAction(event.currentTarget, async () => {
  if (service.accounts) return;
  const p = profile(), raw = $('learner-callsign').value.trim(), callsign = sanitizeCallsign(raw), listed = $('list-on-leaderboard').checked;
  $('callsign-message').textContent = '';
  if (raw && !callsign) { $('callsign-message').textContent = 'Use 2–16 letters, numbers or / for your callsign.'; return; }
  if (listed && !callsign) { $('callsign-message').textContent = 'Add your callsign to join the leaderboard.'; return; }
  // Editing a callsign on a legacy save does not opt its owner into sharing
  // their lifetime score. Show the new choice on its own labeled control.
  const newLegacyIdentity = p.callsign && callsign !== p.callsign && p.leaderboard && !storage.row().listings;
  saveSharing(callsign,listed && !newLegacyIdentity,false);
  identityDirty = false; renderSavedProgress(); leaderboardUpdated = 0;
  $('callsign-message').textContent = newLegacyIdentity ? 'Callsign saved. Check the sharing box to show its total coins.' : 'Callsign saved.';
}));
$('refresh-leaderboard').addEventListener('click', () => refreshLeaderboard(true));
$('start-fresh-mac').addEventListener('click', () => {
  if (!mac || leavingErasedLearner || $('confirm-delete-data').disabled) return;
  cancelProgressReset();
  freshTarget = profile().id;
  $('fresh-mac-message').textContent = '';
  $('fresh-mac-confirmation').hidden = false;
  $('cancel-fresh-mac').focus();
});
$('cancel-fresh-mac').addEventListener('click', () => {
  cancelProgressReset();
  $('start-fresh-mac').focus({preventScroll:true});
});
$('confirm-fresh-mac').addEventListener('click', () => {
  if (!mac || !freshTarget || freshTarget !== profile().id || leavingErasedLearner ||
      $('fresh-mac-confirmation').hidden || $('confirm-delete-data').disabled) return;
  // This action removes only this learner on this Mac. Never issue a server erase.
  try {
    accounts.cancel();
    clearMorseData(freshTarget);
  } catch (error) {
    $('fresh-mac-message').textContent = error.message || 'Could not start fresh. Reopen Morse and try again.';
  }
});
$('delete-all-data').addEventListener('click', () => {
  cancelProgressReset();
  $('delete-data-message').textContent = '';
  $('delete-data-confirmation').hidden = false;
  $('cancel-delete-data').focus({ preventScroll: true });
});
$('cancel-delete-data').addEventListener('click', () => { $('delete-data-confirmation').hidden = true; $('delete-all-data').focus({ preventScroll: true }); });
$('confirm-delete-data').addEventListener('click', async event => {
  if (retiredMacLearner() || leavingErasedLearner || $('delete-data-confirmation').hidden) return;
  const button = event.currentTarget, station = deviceSync;
  button.disabled = true;
  $('cancel-delete-data').disabled = true;
  $('delete-data-message').textContent = 'Deleting your data…';
  try {
    const row = storage.row();
    const legacy = !mac && !browserResetPrefix && storage.storage.getItem('morse.devices.v1');
    let legacyEpoch;
    if (legacy) { try { legacyEpoch = JSON.parse(legacy)?.epoch; } catch { /* A linked V2 device can still authorize erasure. */ } }
    const requirePrivate = !!(row.private || row.hadPrivateBackup || legacy);
    const requirePublisher = Object.values(row.listings || {}).some(listing=>listing.revision>0) || row.choiceSet && profile().leaderboard;
    if (mac?.syncMode === 'offline' && !requirePrivate && !requirePublisher) clearMorseData(profile().id);
    else await station.erase({requirePrivate,requirePublisher,...(legacyEpoch ? {legacyEpoch} : {})});
  } catch (error) {
    $('delete-data-message').textContent = navigator.onLine === false ? 'Reconnect to delete your online backups. Your local progress is still available.' : error.message || 'Deletion could not be confirmed. Try again.';
  } finally { button.disabled = false; $('cancel-delete-data').disabled = false; }
});
$('pair-devices').addEventListener('click', event => pairingAction(event.currentTarget, async () => {
  const invite = deviceSync.status.connected;
  const dialogGeneration = recoveryGeneration;
  const result = await deviceSync.start(deviceLabel(), { invite });
  if (!invite) {
    if (dialogGeneration !== recoveryGeneration || !$('progress-dialog').open || !deviceSync.status.connected) return;
    recoveryPrompt = true;
    renderDeviceSync(deviceSync.status);
    $('recovery-heading').focus();
    return;
  }
  if (!result?.invitation || !deviceSync.status.connected) return;
  pairingOffer = result.invitation;
  const link = `${websiteOrigin}/#pair=${pairingOffer}`;
  $('pair-link').value = link; showPairQr(link);
  $('pair-offer').hidden = false;
  renderDeviceSync(deviceSync.status);
}));
$('copy-pair-link').addEventListener('click', event => pairingAction(event.currentTarget, async () => {
  try { await navigator.clipboard.writeText($('pair-link').value); $('pair-message').textContent = 'Link copied. Open it on your other device.'; }
  catch { $('pair-link').focus(); $('pair-link').select(); $('pair-message').textContent = 'Copy the selected link and open it on your other device.'; }
}));
$('join-pairing').addEventListener('click', event => pairingAction(event.currentTarget, async () => {
  await deviceSync.join(pairingInvitation, deviceLabel());
  pairingInvitation = null;
  renderDeviceSync(deviceSync.status);
}));
$('decline-pairing').addEventListener('click', () => { pairingInvitation = null; renderDeviceSync(deviceSync.status); });
for (const id of ['cancel-pairing', 'cancel-waiting', 'reject-pairing']) $(id).addEventListener('click', event => pairingAction(event.currentTarget, async () => {
  await deviceSync.cancel(); pairingOffer = null; $('pair-offer').hidden = true; renderDeviceSync(deviceSync.status);
}));
$('approve-pairing').addEventListener('click', event => pairingAction(event.currentTarget, async () => {
  const claim = deviceSync.status.invite?.claim;
  if (!claim) return;
  const result = await deviceSync.approve(claim);
  $('pair-message').textContent = 'Paired. Both devices will receive the merged progress.';
}));
$('sync-devices').addEventListener('click', event => {
  const button = event.target.closest('[data-disconnect]');
  if (button) pairingAction(button, () => deviceSync.disconnect(button.dataset.disconnect));
});
let pendingRecovery = null;
$('recover-replace').onclick=e=>pairingAction(e.currentTarget,async()=>{
  if (!pendingRecovery) return;
  await deviceSync.recover(pendingRecovery,$('recovery-old-device').value);
  pendingRecovery=null; $('recovery-replacement').hidden=true;
});
$('station-redeem').onclick=e=>pairingAction(e.currentTarget,async()=>{
  const value=$('station-code').value.trim();
  const invite = invitationFromLink(value, websiteOrigin);
  $('station-code').value='';
  if (invite) { pairingInvitation=invite; renderDeviceSync(deviceSync.status); }
  else if (/^[A-Za-z0-9_-]{32}$/.test(value)) {
    pendingRecovery=null; $('recovery-replacement').hidden=true;
    const devices=await deviceSync.recover(value);
    if (devices) {
      pendingRecovery=value;
      $('recovery-old-device').replaceChildren(...devices.map(d=>new Option(d.label,d.id)));
      $('recovery-replacement').hidden=false;
    }
  }
  else throw new Error('Enter a pairing link or a recovery code from a linked device.');
});
$('station-recovery').onclick=async e=>{
  if (recoveryBusy || !deviceSync.status.connected || deviceSync.status.waiting || !service.privateSync) return;
  const generation = ++recoveryGeneration, id = profile().id;
  recoveryBusy = true; e.currentTarget.disabled = true;
  $('pair-message').textContent = ''; clearRecoveryCode();
  try {
    const { code } = await deviceSync.request('recovery-code');
    if (generation === recoveryGeneration && profile().id === id && deviceSync.status.connected && !deviceSync.status.waiting && $('progress-dialog').open) {
      if (!/^[A-Za-z0-9_-]{32}$/.test(code)) throw Error('The website did not return a recovery code. Try again.');
      issuedRecovery = {code, callsign:profile().callsign, date:new Date()};
      recoveryPrompt = false;
      $('recovery-output').textContent = code; $('recovery-issued').hidden = false;
      $('download-recovery').focus();
    }
  } catch (error) { if (generation === recoveryGeneration) $('pair-message').textContent = error.message; }
  finally { recoveryBusy = false; renderDeviceSync(deviceSync.status); }
};
function clearRecoveryCode() {
  issuedRecovery = null;
  $('recovery-issued').hidden = true;
  $('recovery-output').textContent = '';
}
$('recovery-later').onclick = () => {
  recoveryPrompt = false;
  renderDeviceSync(deviceSync.status);
  $('station-recovery').focus();
};
$('download-recovery').onclick = () => {
  if (!issuedRecovery) return;
  const {code, callsign, date} = issuedRecovery;
  const app = websiteOrigin === devOrigin || mac?.buildChannel === 'dev' ? 'Morse-Dev' : 'Morse';
  const stamp = date.toISOString().split('.')[0].replaceAll(':','-') + 'Z';
  const filename = `${app}-recovery-${callsign?.replaceAll('/','-') || 'no-callsign'}-${stamp}.txt`;
  const contents = [app.replace('-', ' ')+' recovery code', 'Callsign: '+(callsign || 'No callsign'), 'Created: '+date.toISOString(), 'Website: '+websiteOrigin, '', code, '', 'Open Saved progress on a new device and enter this code to restore your private progress.', 'Keep this file private.', ''].join('\n');
  downloadBlob(new Blob([contents],{type:'text/plain;charset=utf-8'}),filename);
};
$('progress-dialog').addEventListener('close',()=>{
  recoveryGeneration++; recoveryPrompt=false; pendingRecovery=null; $('recovery-replacement').hidden=true;
  clearRecoveryCode(); $('station-code').value=''; $('publish-history').hidden=true;
});
for (const [button,publish] of [['share-previous-results',true],['keep-previous-results',false]]) {
  $(button).onclick = () => { storage.decidePreviousScores(profile(),publish); deviceSync.changed(); renderSavedProgress(); };
}
$('preview-history').onclick=e=>pairingAction(e.currentTarget,async()=>{
  const p=profile(), row=storage.row(p.id);
  if (!p.leaderboard || !p.callsign) throw new Error('Enable score sharing for your callsign before previewing a submission.');
  await deviceSync.flushScores();
  const info=await deviceSync.exchange('scores/history-preview',{generation:row.generation});
  if (info.imported) throw new Error('Historical scores have already been imported for this station.');
  $('legacy-score-summary').textContent=`Publish up to ${Math.max(0,row.history.xp-info.previous)} historical coins for ${p.callsign}. Existing historical balance: ${info.previous} coins. This can be done once.`;
  $('publish-history').dataset.consent=String(row.generation); $('publish-history').hidden=false;
});
$('publish-history').onclick=()=>{
  const row=storage.row();
  if (!profile().leaderboard || row.history?.decision!=='pending' || String(row.generation)!==$('publish-history').dataset.consent) return;
  storage.atomic(()=>{Object.assign(row.history,{decision:'queued',id:crypto.randomUUID()});});
  deviceSync.changed(); renderSavedProgress();
};
$('keep-history').onclick=()=>{storage.atomic(()=>{storage.row().history.decision='private';}); renderSavedProgress();};
window.addEventListener('offline', () => {
  if (deviceSync?.status.connected) deviceSync.report({message:'Waiting for connection',error:true});
  else if (deviceSync) renderSyncIndicator(deviceSync.status);
});
async function restoreAccountSharing(device,call) {
  await device.resumeSharing(call);
  if (device===deviceSync && $('progress-dialog').open) renderSavedProgress();
}
const accounts=mountAccounts({
  station:()=>stationFor(profile().id), profile:()=>syncProfile(profile()),
  foundation:()=>storage.row().foundation || syncProfile(newState().profiles[0]),
  ready(info,first,callback) {
    registeredCall=info.callsign; linkReady=true; linkIntro=false;
    if (registeredCall && !callback) {
      if (profile().callsign!==registeredCall) { profile().callsign=registeredCall;persist(); }
      void restoreAccountSharing(deviceSync,registeredCall);
    }
    if (!first && !callback) return;
    let marker;
    try { marker=storage.getItem(accountMarker()); } catch {}
    if (registeredCall) {
      try { storage.setItem(accountMarker(),'linked'); } catch {}
      if ($('callsign-intro-dialog').open) finishDialog($('callsign-intro-dialog'),{returnToPractice:false});
    } else {
      $('intro-callsign').value=profile().callsign || '';
      if (hadSavedLearner) $('intro-share').checked=profile().leaderboard;
    }
    callsignIntroPending=!registeredCall && !pairingInvitation && !callback && marker!=='guest';
    rememberCallsignIntro();
    if (!callback && !showCallsignIntro()) showLessonGuidance();
  },
  async accept(device,result) {
    device.backup();
    registeredCall=result.accountCall;
    identityDirty=false;
    storage.atomic(()=>{
      profile().callsign=registeredCall;
      // The verified sign-in already incorporated this device's progress.
      // Discard a stale delivery journal only after the server acknowledges it.
      device.apply(device.receive(result,null));
    });
    if (result.share!=null) saveSharing(registeredCall,result.share);
    else await restoreAccountSharing(device,registeredCall);
    try { storage.setItem(accountMarker(),'linked'); } catch {}
    callsignIntroPending=false; rememberCallsignIntro();
    if ($('callsign-intro-dialog').open) finishDialog($('callsign-intro-dialog'));
    device.schedule(0); renderDeviceSync(device.status); renderSavedProgress();
  }
});
window.addEventListener('online', () => { void refreshService(); resumeStations(); });
window.addEventListener('focus', refreshService);
window.addEventListener('focus', () => { if (deviceSync.meta()) deviceSync.schedule(0); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (!mac) void refreshService();
  if (deviceSync.meta()) deviceSync.schedule(0);
});
if (pairingInvitation || initialView === 'progress') { openDialog('progress-dialog'); renderDeviceSync(deviceSync.status); }
else if (!showCallsignIntro() && !showLessonGuidance()) focusAnswer({ select: profile().round?.completed });
persist();
void refreshService();
resumeStations();
if (!window.morseMac && navigator.serviceWorker && ['/', '/index.html'].includes(location.pathname)) {
  watchPracticeUpdates({
    worker:navigator.serviceWorker, page:window, doc:document,
    ready:()=>navigator.onLine!==false && !storage.failed && !leavingErasedLearner &&
      !location.search && !location.hash.startsWith('#account') && linkReady && !linkProcessing &&
      $('storage-warning').hidden && !document.querySelector('dialog[open]') &&
      !playing && !continuous && !composing && !nextSignalTimer && !sender?.busy && !sender?.nextTimer &&
      !sender?.keyer?.busy && !sender?.paddleTouches.size && !shack?.capturing &&
      view!=='shack' && !($('answer').value && !profile().round?.completed) &&
      (!storage.row().private || deviceSync.status.synced && !deviceSync.status.waiting),
    reload:()=>location.reload(),
  });
}
if (view === 'journey') refreshLeaderboard();
if (loaded.warning) { $('storage-warning').textContent = loaded.warning; $('storage-warning').hidden = false; }
