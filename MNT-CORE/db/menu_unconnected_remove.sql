-- ═══════════════════════════════════════════════════════════════
-- 백엔드 연동 전인 화면의 메뉴를 원장에서 내린다 — 기존 포털 DB 에 1회 적용(멱등)
--   · 옵저버빌리티: AI 모델 분석, 분산 트레이스
--   · 서비스 마켓플레이스(섹션 포함)
--   · AI 인프라(섹션 포함): 리소스 현황, 인프라 관리, 기술인벤토리 관리
--   · 운영: IAM·접근제어(사용자, 역할·권한, API Key, 감사 로그)
--   새 DB 는 seed.sql 에 이 메뉴가 없으므로 적용하지 않아도 된다.
--   역할 매핑(mnu_role_menu)과 하위 메뉴는 ON DELETE CASCADE 로 함께 지워진다.
--   연동을 마친 화면은 메뉴 관리 화면이나 INSERT 로 다시 넣고, MNT-APP/src/lib/hidden-routes.ts 에서 경로를 뺀다.
--   적용: psql -U portal_user -d openkcloud_portal -f menu_unconnected_remove.sql   (여러 번 돌려도 같음)
-- ═══════════════════════════════════════════════════════════════
BEGIN;

DELETE FROM mnu_menu
 WHERE code IN (
    'obs.insights', 'obs.traces',
    'market.catalog', 'sec.marketplace',
    'aiinfra.resourcemap', 'aiinfra.infra', 'aiinfra.topology', 'sec.aiinfra',
    'iam.users', 'iam.roles', 'iam.apikeys', 'iam.audit', 'ops.iam'
 );

COMMIT;
