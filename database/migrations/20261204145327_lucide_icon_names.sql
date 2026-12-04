-- Stored icons become Lucide names (docs/future-plans/icon-library.md section 3).
--
-- categories.icon, tags.icon, custom_reports.icon and investment_reports.icon
-- held either one of the 32 icons the frontend used to draw by hand, or (in a
-- database the dev or demo seed wrote) an emoji the frontend could not draw at
-- all. From this release the frontend draws any Lucide icon by its name. This
-- migration defines rename_legacy_icon_names(p_user_id), which rewrites:
--
--   * the 16 old names Lucide calls something else (the other 16 are Lucide
--     names already and draw the same thing);
--   * the 17 emoji the seeds wrote, with or without the U+FE0F variation
--     selector;
--
-- and runs it once over every user. A restore of an older backup runs it for
-- the restoring user (backend/src/backup/restore-legacy-normalizations.ts).
-- The same pairs are the frontend's render-time fallback in
-- frontend/src/lib/icons/legacy-icon-names.ts, held equal to this file by
-- legacy-icon-names.contract.test.ts there.
--
-- Rollout: a pod of the previous release reading a renamed value draws its
-- chart-bar fallback until it is replaced; nothing else reads the column.
-- Idempotent: every target is a Lucide name no source matches, so a second
-- run updates nothing.

CREATE OR REPLACE FUNCTION rename_legacy_icon_names(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
    -- Position i of v_old became position i of v_new.
    v_old text[] := ARRAY[
        -- The hand-drawn set.
        'academic-cap',
        'airplane',
        'bolt',
        'building-bank',
        'cash',
        'chart-bar',
        'cog',
        'computer',
        'currency-dollar',
        'device-mobile',
        'document-chart-bar',
        'duplicate',
        'exclamation-triangle',
        'home',
        'receipt-percent',
        'refresh',
        -- The seeds' emoji, matched with U+FE0F removed.
        U&'\+01F4B0',
        U&'\+01F4BC',
        U&'\+01F4C8',
        U&'\+01F4B5',
        U&'\+01F3E0',
        U&'\+01F697',
        U&'\+01F37D',
        U&'\+01F6CD',
        U&'\+01F3AC',
        U&'\2695',
        U&'\+01F4DA',
        U&'\+01F487',
        U&'\+01F4C4',
        U&'\+01F9FE',
        U&'\+01F381',
        U&'\2708',
        U&'\+01F4CC'
    ];
    v_new text[] := ARRAY[
        -- The hand-drawn set.
        'graduation-cap',
        'plane',
        'zap',
        'landmark',
        'banknote',
        'chart-column',
        'settings',
        'monitor',
        'circle-dollar-sign',
        'smartphone',
        'file-chart-column',
        'copy',
        'triangle-exclamation-point',
        'house',
        'receipt',
        'refresh-cw',
        -- The seeds' emoji, matched with U+FE0F removed.
        'wallet',
        'briefcase',
        'trending-up',
        'banknote',
        'house',
        'car',
        'utensils',
        'shopping-bag',
        'clapperboard',
        'stethoscope',
        'book-open',
        'scissors',
        'file-text',
        'receipt',
        'gift',
        'plane',
        'pin'
    ];
BEGIN
    UPDATE categories t SET icon = r.new_icon
      FROM unnest(v_old, v_new) AS r(old_icon, new_icon)
     WHERE replace(t.icon, U&'\FE0F', '') = r.old_icon
       AND (p_user_id IS NULL OR t.user_id = p_user_id);

    UPDATE tags t SET icon = r.new_icon
      FROM unnest(v_old, v_new) AS r(old_icon, new_icon)
     WHERE replace(t.icon, U&'\FE0F', '') = r.old_icon
       AND (p_user_id IS NULL OR t.user_id = p_user_id);

    UPDATE custom_reports t SET icon = r.new_icon
      FROM unnest(v_old, v_new) AS r(old_icon, new_icon)
     WHERE replace(t.icon, U&'\FE0F', '') = r.old_icon
       AND (p_user_id IS NULL OR t.user_id = p_user_id);

    UPDATE investment_reports t SET icon = r.new_icon
      FROM unnest(v_old, v_new) AS r(old_icon, new_icon)
     WHERE replace(t.icon, U&'\FE0F', '') = r.old_icon
       AND (p_user_id IS NULL OR t.user_id = p_user_id);
END;
$fn$;

SELECT rename_legacy_icon_names(NULL);
