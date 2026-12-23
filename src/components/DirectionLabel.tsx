import { directionLabels, tripDirection } from '../domain/direction'
import { ServiceSymbol } from './ServiceSymbol'
import './direction-label.css'

/** FR-058: which way the trip goes, shown the same way to every role. */
export function DirectionLabel({ direction, large = false }: { direction: unknown; large?: boolean }) {
  const value = tripDirection(direction)
  return <span className={`direction-label ${value === 'TO_HOME' ? 'to-home' : 'to-hospital'}${large ? ' is-large' : ''}`}>
    <ServiceSymbol kind={value === 'TO_HOME' ? 'home' : 'hospital'} />{directionLabels[value]}
  </span>
}
