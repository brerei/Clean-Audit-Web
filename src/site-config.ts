const configuredOrigin = process.env.PUBLIC_SITE_ORIGIN;
export const SITE_ORIGIN = (configuredOrigin || 'https://cleanaudit-web.invalid').replace(/\/$/, '');
export const PUBLICATION_APPROVED = process.env.VERCEL_ENV === 'production' && process.env.CLEANAUDIT_PUBLICATION_AUTHORIZED === 'true';
if (PUBLICATION_APPROVED && !configuredOrigin) throw new Error('PUBLIC_SITE_ORIGIN must be set to the authorized production origin.');
