// Stick materials (docs/plans/machine.md 4.13). E [Pa], rho [kg/m^3], yield or allowable stress [Pa], loss factor [-].
import type { Material } from "../../contracts";

export const MATERIALS: Readonly<Record<string, Material>> = Object.freeze({
  steel: Object.freeze({ name: "steel", E: 200e9, rho: 7850, yield: 1000e6, lossFactor: 2e-4 }),
  aluminium: Object.freeze({ name: "aluminium", E: 69e9, rho: 2700, yield: 240e6, lossFactor: 5e-4 }),
  titanium: Object.freeze({ name: "titanium", E: 114e9, rho: 4430, yield: 830e6, lossFactor: 5e-4 }),
  brass: Object.freeze({ name: "brass", E: 100e9, rho: 8500, yield: 200e6, lossFactor: 1e-3 }),
  cfrp: Object.freeze({ name: "cfrp", E: 130e9, rho: 1600, yield: 1000e6, lossFactor: 3e-3 }),
  acrylic: Object.freeze({ name: "acrylic", E: 3.2e9, rho: 1180, yield: 60e6, lossFactor: 5e-2 }),
});

/** Long names for the build sheet. */
export const MATERIAL_WORDS: Readonly<Record<string, string>> = Object.freeze({
  steel: "spring steel wire",
  aluminium: "aluminium 6061-T6",
  titanium: "titanium Ti-6Al-4V",
  brass: "brass",
  cfrp: "pultruded carbon rod",
  acrylic: "acrylic",
});

/** The material of that name, or steel when the name is unknown. */
export function materialOf(name: string): Material {
  return Object.prototype.hasOwnProperty.call(MATERIALS, name) ? MATERIALS[name] : MATERIALS.steel;
}
