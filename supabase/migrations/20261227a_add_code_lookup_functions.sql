-- 공유 코드를 아는 사람만 문제 세트와 학급 결과를 받는 함수 (앱을 배포하기 전에 먼저 실행)
CREATE OR REPLACE FUNCTION public.bingo_set_get(p_code text)
RETURNS TABLE (code text, title text, content text, question_count integer, created_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.code, s.title, s.content, s.question_count, s.created_at
  FROM public.bingo_shared_sets s
  WHERE s.code = upper(trim(p_code));
$$;

CREATE OR REPLACE FUNCTION public.bingo_results_get(p_code text)
RETURNS TABLE (student_alias text, play_mode text, score integer, correct_count integer, wrong_count integer,
  won boolean, missed_questions jsonb, created_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.student_alias, r.play_mode, r.score, r.correct_count, r.wrong_count, r.won, r.missed_questions, r.created_at
  FROM public.bingo_review_results r
  WHERE r.share_code = upper(trim(p_code))
  ORDER BY r.created_at DESC
  LIMIT 200;
$$;

GRANT EXECUTE ON FUNCTION public.bingo_set_get(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bingo_results_get(text) TO anon, authenticated;
