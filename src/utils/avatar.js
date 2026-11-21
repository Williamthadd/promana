// MD5 is used only because Gravatar's URL scheme requires an MD5 hash of the
// normalized email. It is not used for passwords, tokens, signatures, or any
// security-sensitive integrity check; do not reuse it for those.
import md5 from 'blueimp-md5'

function normalizeEmail(email) {
  return (email ?? '').trim().toLowerCase()
}

export function getUserAvatarCandidates(user) {
  const providerPhotoUrls = (user?.providerData ?? [])
    .map((providerProfile) => providerProfile.photoURL)
    .filter(Boolean)

  const normalizedEmail = normalizeEmail(user?.email)
  const gravatarUrl = normalizedEmail
    ? `https://www.gravatar.com/avatar/${md5(normalizedEmail)}?d=404&s=160`
    : null

  return Array.from(
    new Set([user?.photoURL, ...providerPhotoUrls, gravatarUrl].filter(Boolean)),
  )
}
