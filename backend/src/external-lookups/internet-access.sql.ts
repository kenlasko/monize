/**
 * A SQL predicate: the user in `userIdColumn` has the master internet switch
 * (`user_preferences.internet_access_enabled`) on.
 *
 * For the background jobs that reach the internet on a user's behalf and pick
 * their users in SQL (bank auto-sync, the receipt mailbox poll, the AI trivia
 * and insights jobs): while the switch is off the user is not picked, whatever
 * the job's own toggle stores. `userIdColumn` is always a column reference
 * written in code, never a request value.
 */
export function internetAccessEnabledSql(userIdColumn: string): string {
  if (!/^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/i.test(userIdColumn)) {
    throw new Error(`Not a column reference: ${userIdColumn}`);
  }
  return (
    "EXISTS (SELECT 1 FROM user_preferences internet_pref " +
    `WHERE internet_pref.user_id = ${userIdColumn} ` +
    "AND internet_pref.internet_access_enabled = true)"
  );
}
