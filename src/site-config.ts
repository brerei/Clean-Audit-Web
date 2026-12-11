export const SITE_ORIGIN = 'https://brerei-cleanaudit.vercel.app';
export const PUBLICATION_APPROVED = process.env.VERCEL_ENV === 'production' && process.env.CLEANAUDIT_PUBLICATION_AUTHORIZED === 'true';
