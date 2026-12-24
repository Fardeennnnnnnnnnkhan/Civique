'use strict';

/** What a person can choose about. `deadline` is always on in the app, and `digest` is an email only. */
const TOPICS = ['work', 'deadline', 'hold', 'answer', 'digest'];
const STAFF_DEFAULTS = Object.freeze({ work: { app: true, email: true }, deadline: { app: true, email: true }, hold: { app: true, email: false }, answer: { app: true, email: false }, digest: { app: false, email: true } });

/** The events that staff are told about, the kind they belong to, and who is told. Deadline events name their people themselves. */
const STAFF_EVENTS = Object.freeze({
  REPORT_RECEIVED: { topic: 'work', to: ['owner'] },
  WARD_OWNER_UNASSIGNED: { topic: 'work', to: ['admins'] },
  DEPARTMENT_ROUTED: { topic: 'work', to: ['heads'] },
  WORKER_ASSIGNED: { topic: 'work', to: ['worker'] },
  WORK_PLAN_CHANGED: { topic: 'work', to: ['worker'] },
  RESOLUTION_SUBMITTED: { topic: 'work', to: ['owner'] },
  WARD_CHANGED: { topic: 'work', to: ['owner'] },
  WORK_ON_HOLD: { topic: 'hold', to: ['owner', 'worker'] },
  WORK_RESUMED: { topic: 'hold', to: ['owner', 'worker'] },
  CITIZEN_CONFIRMED: { topic: 'answer', to: ['owner', 'worker'] },
  CITIZEN_DISPUTED: { topic: 'answer', to: ['owner', 'heads', 'worker', 'oversight'] },
  INCIDENT_REOPENED: { topic: 'answer', to: ['owner', 'heads', 'worker', 'oversight'] },
  DEADLINE_WARNED: { topic: 'deadline', to: [] },
  DEADLINE_PASSED: { topic: 'deadline', to: [] },
  DEADLINE_LATE: { topic: 'deadline', to: [] },
  DEADLINE_VERY_LATE: { topic: 'deadline', to: [] },
  DEADLINE_PAUSED: { topic: 'deadline', to: ['owner', 'worker'] },
  DEADLINE_RESUMED: { topic: 'deadline', to: ['owner', 'worker'] },
});

/** The saved choices on top of the defaults. Anything unknown is ignored, and a deadline can never be hidden in the app. */
function choicesOf(saved) {
  const result = {};
  for (const topic of TOPICS) {
    const own = saved && typeof saved === 'object' && saved[topic] && typeof saved[topic] === 'object' ? saved[topic] : {};
    result[topic] = { app: typeof own.app === 'boolean' ? own.app : STAFF_DEFAULTS[topic].app, email: typeof own.email === 'boolean' ? own.email : STAFF_DEFAULTS[topic].email };
  }
  result.deadline.app = true;
  result.digest.app = false;
  return result;
}

/** What a city sends at all. People choose within this. `null` means that this way does not exist. */
const CITY_DEFAULTS = Object.freeze({
  staff: { newReport: { app: true, email: false }, repair: { app: true, email: true }, job: { app: true, email: false }, hold: { app: true, email: true }, deadline: { app: true, email: true } },
  citizens: { received: { app: true, email: true }, started: { app: true, email: false }, fixed: { app: true, email: true } },
});
const CITY_GROUPS = Object.freeze({
  staff: { REPORT_RECEIVED: 'newReport', RESOLUTION_SUBMITTED: 'repair', WORKER_ASSIGNED: 'job', WORK_PLAN_CHANGED: 'job', WORK_ON_HOLD: 'hold', WORK_RESUMED: 'hold', DEADLINE_WARNED: 'deadline', DEADLINE_PASSED: 'deadline', DEADLINE_LATE: 'deadline', DEADLINE_VERY_LATE: 'deadline', DEADLINE_PAUSED: 'deadline', DEADLINE_RESUMED: 'deadline' },
  citizens: { REPORT_RECEIVED: 'received', WORK_STARTED: 'started', AWAITING_CITIZEN_CONFIRMATION: 'fixed' },
});
function cityAlertsOf(saved) {
  const result = {};
  for (const audience of ['staff', 'citizens']) {
    result[audience] = {};
    for (const [key, normal] of Object.entries(CITY_DEFAULTS[audience])) {
      const own = saved && typeof saved === 'object' && saved[audience] && typeof saved[audience][key] === 'object' && saved[audience][key] ? saved[audience][key] : {};
      result[audience][key] = { app: typeof own.app === 'boolean' ? own.app : normal.app, email: typeof own.email === 'boolean' ? own.email : normal.email };
    }
  }
  // These always arrive: a late problem in the app, the first news of a report, and the question that only the reporter can answer.
  result.staff.deadline.app = true;
  result.citizens.received = { app: true, email: result.citizens.received.email };
  result.citizens.fixed = { app: true, email: true };
  return result;
}
/** Whether the city sends this event to this audience at all. Events without a switch are always sent. */
function citySends(alerts, audience, type) {
  const key = CITY_GROUPS[audience][type];
  return key ? alerts[audience][key] : { app: true, email: true };
}

const pick = (locale) => (locale === 'hi' ? 1 : 0);
/** What the people who reported a problem read, by email and in the app. */
const REPORTER = {
  REPORT_RECEIVED: ['We have your report. An official will check it.', 'हमें आपकी शिकायत मिल गई। अधिकारी इसकी जाँच करेंगे।'],
  INCIDENT_ACKNOWLEDGED: ['An official accepted the problem you reported. A field worker comes next.', 'अधिकारी ने आपकी बताई समस्या स्वीकार कर ली। अब कर्मचारी चुने जाएँगे।'],
  REPORT_JOINED: ['Someone reported the same problem before you. An official added your report to theirs, so both move together.', 'यही समस्या आपसे पहले किसी ने बताई थी। अधिकारी ने आपकी शिकायत उसमें जोड़ दी, इसलिए दोनों साथ चलेंगी।'],
  REPORT_SEPARATED: ['An official looked again. Your report is now followed on its own.', 'अधिकारी ने फिर से देखा। आपकी शिकायत अब अलग से देखी जाएगी।'],
  WORKER_ASSIGNED: ['A field worker has been assigned to the problem you reported.', 'आपकी बताई समस्या के लिए कर्मचारी चुन लिए गए हैं।'],
  WORK_STARTED: ['A field worker is repairing the problem you reported.', 'कर्मचारी आपकी बताई समस्या ठीक कर रहे हैं।'],
  AWAITING_CITIZEN_CONFIRMATION: ['The problem you reported has been repaired. Please check it and tell us if it is really fixed.', 'आपकी बताई समस्या की मरम्मत हो गई है। कृपया देखकर बताएँ कि क्या यह सच में ठीक हुई।'],
  CITIZEN_CONFIRMED: ['The problem you reported is fixed and closed.', 'आपकी बताई समस्या ठीक होकर बंद हो गई।'],
  CITIZEN_DISPUTED: ['The repair was not good enough. The problem you reported is open again.', 'मरम्मत ठीक नहीं थी। आपकी बताई समस्या फिर से खुल गई है।'],
  INCIDENT_REOPENED: ['The problem you reported is open again.', 'आपकी बताई समस्या फिर से खुल गई है।'],
  REPORT_CLOSED: ['An official closed your report without a repair. Open it to see why.', 'अधिकारी ने आपकी शिकायत मरम्मत के बिना बंद कर दी। कारण देखने के लिए इसे खोलें।'],
};
/** What staff read. The app shows the same words from its own message files. */
const STAFF = {
  REPORT_RECEIVED: ['A new report for you', 'आपके लिए नई शिकायत'],
  WARD_OWNER_UNASSIGNED: ['A ward has no officer for a new report', 'नई शिकायत के वार्ड में कोई अधिकारी नहीं है'],
  DEPARTMENT_ROUTED: ['A problem has a new department', 'एक समस्या का विभाग तय हुआ'],
  WARD_CHANGED: ['A problem is now in your ward', 'एक समस्या अब आपके वार्ड में है'],
  WORK_HANDED_OVER: ['Problems were handed over to you', 'समस्याएँ आपको सौंपी गईं'],
  WORKER_ASSIGNED: ['You have a new job', 'आपके लिए नया काम है'],
  WORK_PLAN_CHANGED: ['The plan for your job changed', 'आपके काम की योजना बदली है'],
  JOB_MOVED: ['Someone else has your job now', 'आपका काम अब किसी और के पास है'],
  RESOLUTION_SUBMITTED: ['A repair photo has arrived', 'मरम्मत की फ़ोटो आ गई है'],
  WORK_ON_HOLD: ['A job is on hold', 'एक काम रुका हुआ है'],
  WORK_RESUMED: ['A job goes on', 'एक काम फिर चल पड़ा'],
  CITIZEN_CONFIRMED: ['The repair is confirmed and closed', 'मरम्मत की पुष्टि हुई और समस्या बंद हुई'],
  CITIZEN_DISPUTED: ['A citizen says it is not fixed', 'नागरिक कहते हैं कि काम ठीक नहीं हुआ'],
  INCIDENT_REOPENED: ['A problem is open again', 'एक समस्या फिर से खुल गई'],
  DEADLINE_WARNED: ['A deadline is close', 'समय सीमा पास है'],
  DEADLINE_PASSED: ['A deadline has passed', 'समय सीमा निकल गई'],
  DEADLINE_LATE: ['A problem is late', 'एक समस्या में देरी हो रही है'],
  DEADLINE_VERY_LATE: ['A problem is very late', 'एक समस्या में बहुत देरी हो रही है'],
  DEADLINE_PAUSED: ['A deadline is paused', 'एक समय सीमा रोकी गई'],
  DEADLINE_RESUMED: ['A deadline runs again', 'एक समय सीमा फिर चल रही है'],
};
const reporterLine = (type, locale) => (REPORTER[type] ? REPORTER[type][pick(locale)] : null);
const staffTitle = (type, locale) => (STAFF[type] ? STAFF[type][pick(locale)] : null);

module.exports = { TOPICS, STAFF_DEFAULTS, STAFF_EVENTS, CITY_DEFAULTS, choicesOf, cityAlertsOf, citySends, reporterLine, staffTitle };
