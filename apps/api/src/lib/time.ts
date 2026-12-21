export const addMinutes = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);
export const addHours = (d: Date, h: number) => addMinutes(d, h * 60);
export const PLAN_TTL_HOURS = 24;
export const TOKEN_TTL_MIN = 30;
