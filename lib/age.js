/** Today's date in India, like 2026-12-24. Dates of birth are written the same way. */
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
