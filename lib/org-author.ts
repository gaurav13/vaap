export const ORG_AUTHOR_NAME = "VAAP Administration"
export const ORG_AUTHOR_ROLE = "organization"

export function isOrgAuthor(authorRole: string | null | undefined) {
  return authorRole === ORG_AUTHOR_ROLE
}
