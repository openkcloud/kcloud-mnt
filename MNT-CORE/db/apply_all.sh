#!/usr/bin/env bash
# MNT-CORE 포털 DB 스키마 전체 적용 — 빈 데이터베이스에 db/ 의 SQL 을 정해진 순서로 넣는다.
#
#   사용: ./db/apply_all.sh "postgresql://portal_user:<비밀번호>@localhost:5432/openkcloud_portal"
#         (주소를 주지 않으면 PGHOST·PGPORT·PGUSER·PGPASSWORD·PGDATABASE 환경변수를 쓴다)
#   준비: psql, 그리고 portal_user 역할과 빈 데이터베이스(예: createuser portal_user && createdb -O portal_user openkcloud_portal).
#         ddl.sql 이 pgcrypto 확장을 만들므로 권한이 없으면 관리자 계정으로 먼저
#         CREATE EXTENSION pgcrypto; 를 실행해 둔다.
#
# 순서는 tests/run_tests.sh 와 같다. 새 SQL 파일을 추가하면 아래 목록과 tests/run_tests.sh 에 함께 넣는다.
# 목록에 없는 paas_project_cluster.sql · menu_accelerator.sql · menu_keypair_admin.sql · menu_unconnected_remove.sql 은
# 이미 운영 중인 DB 에 뒤늦게 넣던 보완분이다. 내용이 ddl.sql · seed.sql 에 들어 있어 새 DB 에는 적용하지 않아도 된다.
set -euo pipefail
cd "$(dirname "$0")"

FILES=(
  ddl.sql
  seed.sql
  migration_v0.2_ticket.sql
  migration_v0.3_auth.sql
  migration_v0.4_project_org_nullable.sql
  provision_queue.sql
  paas_cluster_request.sql
  ai_workspace.sql
  migration_v0.5_accel_model_map.sql
  migration_v0.6_tkt_title.sql
  migration_v0.7_tkt_finished.sql
)

for f in "${FILES[@]}"; do
  echo "적용: $f"
  psql ${1:+"$1"} -q -v ON_ERROR_STOP=1 -f "$f" >/dev/null
done
echo "완료: ${#FILES[@]}개 파일 적용"
