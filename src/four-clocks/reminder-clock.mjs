/** Reminder identity follows actual intake, not the separately displayed whole-meal clock. */
export function reminderClockRow(clockStatus, kind) {
  if (kind === 'water') return clockStatus?.clocks?.find(row => row.kind === 'water') ?? null
  if (kind !== 'meal') throw Error('invalid_reminder_kind')
  return clockStatus?.mealReminderClock ?? null
}
