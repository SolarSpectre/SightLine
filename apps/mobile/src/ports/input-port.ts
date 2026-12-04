import type { InputSample } from "../domain";

/**
 * Pitch / MIDI input behind a port.
 * MVP: self-grade / manual samples; real adapters post-MVP.
 */
export interface InputPort {
  capture(): Promise<InputSample>;
  isAvailable(): Promise<boolean>;
}
