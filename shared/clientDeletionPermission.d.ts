type Employee = { role?: string | null; cin?: string | null; type_compte?: unknown } | null | undefined;
export function canDeleteClient(user: Employee): boolean;
export function canDeleteContact(user: Employee, contactType: string | null | undefined): boolean;
