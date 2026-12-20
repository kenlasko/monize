-- Employee option securities get their own type (issue #3166,
-- docs/specs/stock-options.md section 6.5)
--
-- A security that carries an employee option event (OPTION_GRANT,
-- OPTION_VEST, OPTION_EXERCISE or OPTION_EXPIRE) and is typed OPTION or not
-- typed at all becomes EMPLOYEE_OPTION: Money 2000 imported its employee
-- stock option type ("Mitarbeiteraktienoption") as OPTION, and Money Plus and
-- QIF left the type empty. No option column is set, so the option CHECKs of
-- 20261220193028_security_option_fields.sql hold.
--
-- Idempotent: a second pass finds no OPTION or untyped security left with
-- such a row, because the first pass retyped them.

UPDATE securities s
   SET security_type = 'EMPLOYEE_OPTION'
 WHERE (s.security_type IS NULL OR s.security_type = 'OPTION')
   AND EXISTS (
         SELECT 1
           FROM investment_transactions it
          WHERE it.security_id = s.id
            AND it.action IN ('OPTION_GRANT', 'OPTION_VEST',
                              'OPTION_EXERCISE', 'OPTION_EXPIRE')
       );
