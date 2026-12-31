/**
 * Shared "give me this user's time zone from progress" port.
 *
 * The achievements forwarder and the quests service both need to
 * resolve the user's IANA zone from the progress service's
 * IAM-gated `/internal/progress/today/{userId}` route. Both services
 * swallow a failure and move on, so the contract is "return null on
 * any failure" rather than "throw".
 */
export interface TimeZoneLookup {
  lookup(userId: string): Promise<string | null>;
}
