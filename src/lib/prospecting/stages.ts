/**
 * The five Kanban columns, their order and labels. Client-safe (pure data),
 * shared by the board, the detail sheet and the API validation.
 */
import { STAGES, type Stage } from "./types";

export { STAGES };
export type { Stage };

/** English labels shown in the admin UI (the Spanish requirement names in comments). */
export const STAGE_LABEL: Record<Stage, string> = {
  new: "New, not sent", // Nuevos sin enviar
  no_chance: "No chance", // Sin chance
  cold: "Cold", // Fría
  likely: "Likely", // Probable
  won: "Won", // Venta
};

/** Short one-line hint describing each column (for empty states / tooltips). */
export const STAGE_HINT: Record<Stage, string> = {
  new: "Loaded contacts that haven't received the first email yet.",
  no_chance: "Rejected, bounced, or asked not to be contacted.",
  cold: "Showed interest or left it under evaluation, then went quiet.",
  likely: "Concrete interest: asked for dates, price, or a call.",
  won: "Reserved or paid.",
};

export function isStage(v: unknown): v is Stage {
  return typeof v === "string" && (STAGES as readonly string[]).includes(v);
}
