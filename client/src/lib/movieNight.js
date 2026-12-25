/**
 * Does tonight look like Family Movie Night? Friday, with the whole family in
 * (friends welcome). Used to pre-tick "Family movie night" when logging an
 * Options pick, because that tag is what moves the choosing rotation on. It's
 * only a default: the toggle in the log form can still be switched off.
 *
 * @param {string[]} participants who's in tonight
 * @param {string[]} familyNames every family member
 * @param {Date} [now] in the viewer's own timezone
 */
export function isFamilyMovieNight(participants, familyNames, now = new Date()) {
  const isFriday = now.getDay() === 5;
  return isFriday && familyNames.every((name) => participants.includes(name));
}
