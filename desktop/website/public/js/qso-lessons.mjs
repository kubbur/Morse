// Shared RX/TX syllabus. The row index is appended to published save IDs.
export const qsoLessons = [
  ['Check the frequency','Ask whether the frequency is in use.', ['QRL?', 'QRL? K','PSE K']],
  ['Invite a call','Listen for CQ, DE and the invitation to reply.', ['CQ DE','CQ CQ','CQ DX K']],
  ['Identify a station','Copy both the prefix and suffix.', ['DE TF3KBR','DE EA5ABC','DE G4CW']],
  ['Answer CQ','Send the called station first, then your own.', ['TF3KBR DE G4CW','EA5ABC DE TF3KBR','G4CW DE EA5ABC']],
  ['Signal reports','Pass readability, strength and tone.', ['UR RST 579','RST 559 BK','RST 599 TU']],
  ['Confirm reception','Acknowledge the report before continuing.', ['R R TNX','QSL 579','FB TU']],
  ['Exchange names','Introduce yourself and listen for the other name.', ['NAME IS ANNA','OP LUIS','NAME TOM']],
  ['Exchange locations','Send your town after QTH.', ['QTH OSLO','QTH MADRID','QTH LONDON']],
  ['Describe the station','Give rig and power in watts.', ['RIG QMX','PWR 5 W','RIG KX2 10 W']],
  ['Compare antennas','Identify the antenna used on this contact.', ['ANT DIPOLE','ANT EFHW','ANT VERTICAL']],
  ['Ask for a repeat','Ask for just the detail you missed.', ['AGN PSE','QTH AGN?','NAME AGN PSE']],
  ['Change pace','Request a different sending speed.', ['QRS PSE','PSE QRQ','QRS 12 WPM']],
  ['Correct a report','Send the correction and repeat the corrected value.', ['CORR 579','RPT RST 559','QSL RST 599']],
  ['Pass the turn','Practise joined procedural signals.', ['HW CPY? BK','UR TURN KN','OK AS']],
  ['Close the contact','Thank the other station and sign off.', ['TNX FER QSO 73','CU AGN 73 SK','GL ES 73 SK']],
  ['Call and sign off','Finish both ends of a contact, then try QSO practice in The Shack.', ['CQ CQ DE TF3KBR K','G4CW DE TF3KBR KN','TF3KBR DE G4CW 73 SK']],
];
export const joinSignals = text => text.replace(/\b(BK|KN|SK|AS)\b/g,'<$1>');
export const rxChapters = [
  [1,'Alphabet'],[94,'CW shorthand'],[101,'Numbers'],[141,'Radio numbers'],[149,'Punctuation'],
  [169,'Radio signals'],[193,'Alphabet by ear'],[293,'Numbers by ear'],[329,'Punctuation by ear'],
  [349,'Radio signals by ear'],[373,'Radio messages'],[393,'On-air review'],[401,'Icelandic letters'],[407,'QSO practice']
];
export const rxChapter = n => rxChapters.findLast(([first])=>n>=first)?.[1];
