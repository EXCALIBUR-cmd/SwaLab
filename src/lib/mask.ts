// The tracking page is reachable by anyone holding the link, so contact details are always masked.
export function maskPhone(p: string): string {
  const digits = p.replace(/\D/g, "");
  return digits.length >= 4 ? `+91 ******${digits.slice(-4)}` : "****";
}

export function maskEmail(e: string): string {
  const [user, domain] = e.split("@");
  if (!user || !domain) return "****";
  return `${user[0]}****@${domain}`;
}
