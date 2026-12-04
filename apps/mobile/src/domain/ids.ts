/** Opaque branded string ids used across the Practice-Core Hub. */

export type UserId = string & { readonly __brand: "UserId" };
export type SessionId = string & { readonly __brand: "SessionId" };
export type SkillId = string & { readonly __brand: "SkillId" };

/** ISO-8601 datetime string. */
export type ISODateTime = string & { readonly __brand: "ISODateTime" };

export function asUserId(value: string): UserId {
  return value as UserId;
}

export function asSessionId(value: string): SessionId {
  return value as SessionId;
}

export function asSkillId(value: string): SkillId {
  return value as SkillId;
}

export function asISODateTime(value: string): ISODateTime {
  return value as ISODateTime;
}

export function nowISO(date: Date = new Date()): ISODateTime {
  return asISODateTime(date.toISOString());
}
