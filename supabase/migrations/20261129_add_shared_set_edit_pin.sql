-- Optional extension: Edit-PIN support for updating shared sets while keeping the same 6-digit code
ALTER TABLE public.bingo_shared_sets
  ADD COLUMN IF NOT EXISTS edit_pin_hash text;

CREATE OR REPLACE FUNCTION public.bingo_set_update(
  p_code text,
  p_title text,
  p_content text,
  p_count integer,
  p_pin_hash text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated integer := 0;
BEGIN
  IF coalesce(p_pin_hash, '') = '' THEN
    RETURN false;
  END IF;
  UPDATE public.bingo_shared_sets
  SET title = left(trim(p_title), 60),
      content = left(trim(p_content), 40000),
      question_count = greatest(1, least(200, coalesce(p_count, 1)))
  WHERE code = upper(trim(p_code))
    AND edit_pin_hash = p_pin_hash;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

GRANT EXECUTE ON FUNCTION public.bingo_set_update(text, text, text, integer, text) TO anon, authenticated;
