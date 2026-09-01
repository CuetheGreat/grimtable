/**
 * Adapts the async SRD loader (srdSource) to the `SrdFinders` shape that
 * src/engine/characterBuilder.ts expects as an injected dependency.
 *
 * @module data/srdFinders
 */

import type {
  Open5eArmor,
  Open5eBackground,
  Open5eClass,
  Open5eFeat,
  Open5eSpecies,
  Open5eSubclass,
  SrdFinders,
} from '../engine/srdTypes';
import {
  findArmor2024,
  findBackground2024,
  findClass2024,
  findFeat2024,
  findSpecies2024,
  findSubclass2024,
} from './srdSource';

export const srdFinders: SrdFinders = {
  findClass: (name) => findClass2024<Open5eClass>(name),
  findSubclass: (name) => findSubclass2024<Open5eSubclass>(name),
  findSpecies: (name) => findSpecies2024<Open5eSpecies>(name),
  findBackground: (name) => findBackground2024<Open5eBackground>(name),
  findFeat: (name) => findFeat2024<Open5eFeat>(name),
  findArmor: (name) => findArmor2024<Open5eArmor>(name),
};
