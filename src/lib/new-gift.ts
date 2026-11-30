export const NEW_GIFT_DAYS = 7;

export const IS_NEW_GIFT_SQL = `i.created_at > now() - interval '${NEW_GIFT_DAYS} days'`;
