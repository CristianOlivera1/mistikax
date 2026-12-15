function readNamePart(metadata: Record<string, unknown>, key: string): string {
  const value = metadata[key];
  return typeof value === "string" ? value.trim() : "";
}

function isEmail(value: string, email: string): boolean {
  return value.toLocaleLowerCase() === email.toLocaleLowerCase();
}

export function resolveCustomerName(
  profileName: string | null | undefined,
  metadata: Record<string, unknown>,
  email: string,
): string {
  const savedName = profileName?.trim() ?? "";
  if (savedName && !isEmail(savedName, email)) return savedName;

  const metadataName =
    readNamePart(metadata, "full_name") || readNamePart(metadata, "name");
  if (metadataName && !isEmail(metadataName, email)) return metadataName;

  const givenName = readNamePart(metadata, "given_name");
  const familyName = readNamePart(metadata, "family_name");
  return [givenName, familyName]
    .filter((part) => part && !isEmail(part, email))
    .join(" ");
}
