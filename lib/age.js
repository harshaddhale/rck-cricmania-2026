/** Today's date in India, like 2026-12-24. Dates of birth are written the same way. */
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const ageOn = (dob, date) => date.slice(0, 4) - dob.slice(0, 4) - (date.slice(5) < dob.slice(5) ? 1 : 0);
