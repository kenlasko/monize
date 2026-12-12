-- Payee abbreviations: short codes a person types to pick a payee in the
-- transaction form's payee picker and in Quick Add ("hd" for Home Depot).
--
-- A payee holds up to ten. Payee and category abbreviations share one
-- namespace per user: a code names at most one payee or one category, never
-- both, so Quick Add never has to guess what a typed code means. Category
-- against category is already the partial unique index
-- uq_categories_user_abbreviation; everything else is the trigger below,
-- which every writer meets (the forms, the Money import, a restore).
--
-- The trigger serialises one user's abbreviation writes on a transaction-level
-- advisory lock keyed on the user (LockScope.AbbreviationNamespace, 13, in
-- backend/src/common/db/locks.ts), then looks for the code among the user's
-- other payees and categories. Two concurrent writers of the same code are
-- therefore ordered, and the second sees the first's committed row (READ
-- COMMITTED takes a fresh snapshot per statement inside PL/pgSQL). A clash is
-- raised as a unique violation named abbreviation_namespace, which the
-- services answer with the same 409 as their own pre-check. Comparison
-- ignores case, as the category index does.
--
-- The trigger meets the lock with its row already locked, so a service path
-- that may lock payee or category rows first takes the same lock as the first
-- statement of its transaction (lockAbbreviationNamespace); the trigger's
-- acquisition is then re-entrant and the advisory-before-row order holds.

ALTER TABLE payees ADD COLUMN IF NOT EXISTS abbreviations TEXT[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE payees DROP CONSTRAINT IF EXISTS ck_payees_abbreviations_count;
ALTER TABLE payees ADD CONSTRAINT ck_payees_abbreviations_count
    CHECK (cardinality(abbreviations) <= 10);

CREATE OR REPLACE FUNCTION enforce_abbreviation_namespace() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    wanted TEXT[];
    clash TEXT;
BEGIN
    IF TG_TABLE_NAME = 'categories' THEN
        IF NEW.abbreviation IS NULL THEN
            RETURN NEW;
        END IF;
        IF TG_OP = 'UPDATE' AND lower(NEW.abbreviation) IS NOT DISTINCT FROM lower(OLD.abbreviation) THEN
            RETURN NEW;
        END IF;
        wanted := ARRAY[lower(NEW.abbreviation)];
    ELSE
        IF cardinality(NEW.abbreviations) = 0 THEN
            RETURN NEW;
        END IF;
        IF TG_OP = 'UPDATE' AND NEW.abbreviations IS NOT DISTINCT FROM OLD.abbreviations THEN
            RETURN NEW;
        END IF;
        SELECT array_agg(DISTINCT lower(a)) INTO wanted FROM unnest(NEW.abbreviations) AS a;
        IF cardinality(wanted) < cardinality(NEW.abbreviations) THEN
            RAISE EXCEPTION 'a payee lists the same abbreviation twice'
                USING ERRCODE = 'unique_violation', CONSTRAINT = 'abbreviation_namespace';
        END IF;
    END IF;

    PERFORM pg_advisory_xact_lock(13, hashtext(NEW.user_id::text));

    SELECT a INTO clash
      FROM payees p, unnest(p.abbreviations) AS a
     WHERE p.user_id = NEW.user_id
       AND (TG_TABLE_NAME = 'categories' OR p.id <> NEW.id)
       AND lower(a) = ANY (wanted)
     LIMIT 1;
    IF clash IS NULL AND TG_TABLE_NAME = 'payees' THEN
        SELECT c.abbreviation INTO clash
          FROM categories c
         WHERE c.user_id = NEW.user_id
           AND lower(c.abbreviation) = ANY (wanted)
         LIMIT 1;
    END IF;
    IF clash IS NOT NULL THEN
        RAISE EXCEPTION 'the abbreviation "%" is already in use', clash
            USING ERRCODE = 'unique_violation', CONSTRAINT = 'abbreviation_namespace';
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_payees_abbreviation_namespace ON payees;
CREATE TRIGGER trg_payees_abbreviation_namespace
    BEFORE INSERT OR UPDATE OF abbreviations ON payees
    FOR EACH ROW EXECUTE FUNCTION enforce_abbreviation_namespace();

DROP TRIGGER IF EXISTS trg_categories_abbreviation_namespace ON categories;
CREATE TRIGGER trg_categories_abbreviation_namespace
    BEFORE INSERT OR UPDATE OF abbreviation ON categories
    FOR EACH ROW EXECUTE FUNCTION enforce_abbreviation_namespace();
