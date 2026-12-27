-- 표를 직접 읽는 길을 막는다 (새 앱이 배포된 뒤 실행)
-- 1) 문제 세트와 학급 결과: 목록을 통째로 읽을 수 없다. bingo_set_get / bingo_results_get 으로만 받는다.
DROP POLICY IF EXISTS "bingo_shared_sets_select_public" ON public.bingo_shared_sets;
DROP POLICY IF EXISTS "bingo_review_results_select_public" ON public.bingo_review_results;
REVOKE SELECT ON public.bingo_shared_sets, public.bingo_review_results FROM anon, authenticated;

-- 2) 공개 문제 창고: 누구나 보되 수정 비밀번호 값(edit_pin_hash)은 읽을 수 없다.
REVOKE SELECT ON public.bingo_public_library FROM anon, authenticated;
GRANT SELECT (id, title, subject, grade, author_alias, content, question_count,
  likes_count, downloads_count, report_count, created_at)
  ON public.bingo_public_library TO anon, authenticated;
