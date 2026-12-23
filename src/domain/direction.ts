/** FR-058: which way the patient travels. A missing direction always means a trip to hospital,
 * so bookings, pages and messages from before this choice existed keep their meaning. */
export type TripDirection = 'TO_HOSPITAL' | 'TO_HOME'
export const tripDirection = (value: unknown): TripDirection => value === 'TO_HOME' ? 'TO_HOME' : 'TO_HOSPITAL'
export const directionLabels: Record<TripDirection, string> = { TO_HOSPITAL: 'บ้าน → โรงพยาบาล', TO_HOME: 'โรงพยาบาล → บ้าน' }
