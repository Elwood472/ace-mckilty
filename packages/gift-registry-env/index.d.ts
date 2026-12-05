export function read(name: string): string;
export function databaseUrl(): string;
export function envKeyCount(): number;
export function has(name: string): boolean;
export function databaseVisibility(): "present" | "empty" | "missing";
