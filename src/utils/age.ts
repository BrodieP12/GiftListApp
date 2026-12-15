/**
 * age.ts
 *
 * Works out ages from a birthday, to the day: someone born on 20 December
 * 2013 is 12 on 15 December 2026, not 13.
 */

/** The minimum age for an account without the under-13 protections. */
export const MINOR_AGE_LIMIT = 13;

/** Whole years between `birthday` and `today` (the birthday counts from that day). */
export function ageOn(birthday: Date, today: Date = new Date()): number {
  let age = today.getFullYear() - birthday.getFullYear();
  const hadBirthdayThisYear =
    today.getMonth() > birthday.getMonth() ||
    (today.getMonth() === birthday.getMonth() && today.getDate() >= birthday.getDate());
  if (!hadBirthdayThisYear) age -= 1;
  return age;
}

/** Whether someone with this birthday is under 13 today. */
export function isUnder13(birthday: Date, today: Date = new Date()): boolean {
  return ageOn(birthday, today) < MINOR_AGE_LIMIT;
}
