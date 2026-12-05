# openKcloud - kcloud-mnt 통합 관리 포털

**kcloud-mnt**는 openKcloud의 통합 관리 포털 모노레포입니다.
이종 AI반도체(GPU·NPU·PIM) 기반 IaaS(OpenStack)·PaaS(Kubernetes/Magnum)·AI 개발환경(Kubeflow)·관측(Prometheus/Loki)을
하나의 포털에서 신청·승인·운영할 수 있도록 MSA 백엔드(FastAPI)와 웹 UI(Next.js)로 구성합니다.

- 현재 버전: **v0.2.0** (openKcloud 3차 통합 릴리즈)
- 라이선스: Apache License 2.0

## 접속 주소 (ETRI 테스트배드)

| 서비스 | 주소 | 비고 |
|---|---|---|
| 통합 관리 포털 | `https://portal.kcloud.etri:25443` | Keycloak 로그인(주소창 호스트 유지) |
| 워크플로(Temporal) 화면 | `https://temporal.kcloud.etri:25443` | 로그인 없음 - 사내망에서만 |
| 인증 서버(Keycloak) 관리 | `https://keycloak.kcloud.etri:25443/admin` | 관리자 전용 |

> 테스트배드(ETRI 관리망)는 공인 DNS가 없습니다. 접속 PC의 hosts 파일에 호스트를 등록해야 열립니다
> - 등록 값은 [`docs/포털_배포_가이드.md`](docs/포털_배포_가이드.md) 0장 참고. 계정은 포털 관리자에게 요청하세요.

## 모듈

| 모듈 | 역할 | 스택 | v0.2.0 상태 |
|---|---|---|---|
| [MNT-APP](MNT-APP/) | 포털 웹 UI | Next.js 16 · React 19 · TypeScript | Keycloak 로그인, DB 기반 메뉴, IaaS·PaaS·AI 노트북 실연동 화면 |
| [MNT-CORE](MNT-CORE/) | 포털 코어 - IAM·메뉴·공통코드·자원신청·감사 (**PostgreSQL 유일 소유자**) | FastAPI | 동작 - 토큰 검증·세션 관리, 자원신청 스테퍼, 프로비저닝 워커 |
| [MNT-IAAS](MNT-IAAS/) | OpenStack 자원 중개 | FastAPI | 동작 - 프로젝트·가상서버·네트워크·볼륨·보안그룹·쿼터·스냅샷 |
| [MNT-PAAS](MNT-PAAS/) | Magnum/Kubernetes 중개 | FastAPI | 클러스터·템플릿·노드그룹·워크로드(파드) 관리 |
| [MNT-OBS](MNT-OBS/) | 모니터링 질의(KCloud Monitor v2·Prometheus/Loki) | FastAPI | 모니터링 API 연동 |
| [MNT-AINB](MNT-AINB/) | AI 노트북(Kubeflow) 중개 | FastAPI | 노트북·IDE 프록시, 자원신청 `ai-workspace` 연동 |
| [MNT-WORKFLOW](MNT-WORKFLOW/) | 자원 프로비저닝 워크플로 서버 | Temporal(공식 이미지) | 테스트배드 배포 |
| [charts/](charts/) | Helm 차트 - 포털 전체(`openkcloud-portal`), Keycloak·로그인 테마 | Helm | - |

## 화면별 연동 현황
v0.2.0 기준으로 포털 메뉴 화면 29개가 백엔드 모듈을 거쳐 상위 시스템과 연동합니다.
화면별 연동 백엔드와 연동 내용은 [`docs/화면별_연동_현황.md`](docs/화면별_연동_현황.md)에 정리했습니다.

| 메뉴 | 화면 | 연동 백엔드 |
|---|---|---|
| 옵저버빌리티 | 인프라 모니터링, 로그·이벤트, 알람 | MNT-OBS |
| 클라우드 자원 | 자원 신청 관리 | MNT-CORE |
| 클라우드 자원 | IaaS(프로젝트, 가상서버, 네트워크, 라우터, 보안 그룹, 키페어, 볼륨·스토리지, 이미지, 플레이버, 디바이스 프로파일, 가속기 장치 현황) | MNT-IAAS |
| 클라우드 자원 | PaaS(클러스터, 클러스터 템플릿, 워크로드, 서비스·인그레스, 스토리지, 설정 관리) | MNT-PAAS |
| AI 개발환경 | AI 노트북(개요, 워크스페이스, 개발환경, 학습의 파이프라인과 실험, 모델 배포, 성능 분석) | MNT-AINB |
| 운영 | 메뉴 관리 | MNT-CORE |

### 화면 노출 기준
백엔드 연동을 마친 화면만 포털에 노출합니다.

- **노출 범위**: 위 표의 연동 화면 29개, 하위 기능으로 이동하는 설정 화면, 첫 화면인 통합 대시보드입니다.
- **닫는 방식**: 연동을 마치지 않은 화면은 사이드바 메뉴에서 빼고 주소 접근도 닫습니다. 주소를 직접 입력하면 첫 화면으로 이동합니다.
- **관리 위치**: 닫는 경로는 [`MNT-APP/src/lib/hidden-routes.ts`](MNT-APP/src/lib/hidden-routes.ts) 한 곳에서 관리합니다. 사이드바(정적 메뉴, MNT-CORE 메뉴 응답)와 주소 접근 제어가 이 목록을 함께 사용합니다.
- **통합 대시보드**: 첫 화면의 요약 API(`/api/dashboard/*`)는 백엔드 구현 전이며, 현재는 예시 응답을 표시합니다.

연동을 마친 화면을 다시 여는 절차는 다음과 같습니다.

1. `hidden-routes.ts`의 목록에서 해당 경로를 뺍니다.
2. 포털 DB에 메뉴를 등록합니다. 메뉴 관리 화면의 「메뉴 추가」를 쓰거나 `MNT-CORE/db/seed.sql`에 메뉴와 역할 매핑 행을 추가합니다.
3. [`docs/화면별_연동_현황.md`](docs/화면별_연동_현황.md)와 위 표에 화면을 추가합니다.

## 아키텍처 원칙
- **API Gateway = Istio(Envoy).** 각 모듈이 `/api/<domain>`을 직접 서빙하고, VirtualService prefix 매칭만으로 라우팅합니다.
- **인증 = Keycloak(OIDC Authorization Code + PKCE).** MNT-CORE가 토큰·세션을 검증하고, 다른 모듈은 `/api/core/auth/me`로 사용자를 확인합니다.
- **자원 프로비저닝 = Temporal 워크플로.** 신청·승인 후 VM·AI 워크스페이스 생성은 MNT-CORE/MNT-IAAS/MNT-AINB 워커가 처리합니다.
- **DB는 MNT-CORE만 소유.** 자원 실시간 상태는 저장하지 않고 상위 시스템(OpenStack·K8s·모니터링)을 라이브 조회합니다.
- **설정은 전부 환경변수 주입(12-factor).** 비밀값은 배포 시점에 Secret으로 주입하며 저장소에 커밋하지 않습니다.

## 빠른 시작

### 데모 실행 (로그인·백엔드 없이 화면 보기)
저장소를 내려받은 직후 포털 화면을 열어 볼 수 있습니다. Node.js 20.9 이상만 있으면 됩니다.
```bash
cd MNT-APP
npm install
npm run demo                                      # http://localhost:3000
```
- Keycloak 로그인과 백엔드 없이 예시 데이터로 전체 메뉴를 엽니다. 화면 위 띠에서 관리자 화면과 사용자 화면을 바꿉니다.
- 표시되는 값은 지어낸 예시 데이터이고, 생성·변경·삭제는 반영되지 않습니다.
- 정적 결과물은 `npm run build:demo`로 만들며 `out/` 폴더를 정적 서버로 열면 됩니다(예: `python3 -m http.server 3000 -d out`).

### 실 데이터 연동 실행 (로컬 개발)
실 데이터 연동 화면은 아래 「요구 환경」이 갖춰져야 동작합니다.
```bash
# 프론트
cd MNT-APP && npm install
cp .env.example .env.local                        # NEXT_PUBLIC_KEYCLOAK_URL 에 로그인에 쓸 Keycloak 주소 지정
npm run dev                                       # http://localhost:3000 → Keycloak 로그인

# 포털 DB - 빈 데이터베이스에 스키마·시드·마이그레이션 전체 적용
./MNT-CORE/db/apply_all.sh "postgresql://portal_user:<비밀번호>@localhost:5432/openkcloud_portal"

# 코어 백엔드
cd MNT-CORE && pip install -r requirements.txt
cp config.env.example config.env                  # DATABASE_URL, KEYCLOAK_* 설정
uvicorn app.main:app --reload --port 8000         # /healthz (그 밖의 API는 로그인 토큰 필요)
```
- `NEXT_PUBLIC_KEYCLOAK_URL`을 지정하지 않으면 개발사 내부 개발용 Keycloak 주소를 사용하므로 외부에서는 로그인할 수 없습니다.
- Keycloak에는 realm `openkcloud_realm`과 클라이언트 `mnt-app-client`가 있어야 합니다. realm 정의는 [`charts/infra/keycloak/realm/openkcloud_realm.json`](charts/infra/keycloak/realm/openkcloud_realm.json)에 있습니다.
- IaaS·워크플로 실행, 개발용 Keycloak 설정은 [`docs/인계_현재맥락.md`](docs/인계_현재맥락.md) 5장을 참고하세요.

### 요구 환경
| 구성 요소 | 사용하는 모듈 | 없을 때 |
|---|---|---|
| Node.js 20.9 이상 | MNT-APP | 실행 불가 |
| Keycloak (realm `openkcloud_realm`) | MNT-APP 로그인, MNT-CORE 토큰 검증 | 로그인 불가(데모 실행만 가능) |
| PostgreSQL 17 | MNT-CORE | 메뉴·자원 신청·멤버 등 포털 API 오류 |
| Temporal | MNT-CORE, MNT-IAAS, MNT-AINB 워커 | 자원 프로비저닝 실행 불가(서버는 기동) |
| OpenStack (Keystone, Nova, Neutron, Cinder, Glance, Cyborg, Placement, Magnum) | MNT-IAAS, MNT-PAAS | IaaS·PaaS 화면 조회 실패 |
| Kubernetes 서비스 클러스터와 Kubeflow | MNT-PAAS, MNT-AINB | 워크로드·AI 노트북 화면 조회 실패 |
| KCloud Monitor v2 (Prometheus, Loki) | MNT-OBS | 모니터링·로그·알람 화면 조회 실패 |

모듈별 설정 항목은 각 모듈의 `config.env.example`에 있습니다.

## 배포 (관리 K8s)
```bash
./scripts/build-push.sh                           # 모듈 이미지 빌드 → Harbor push
helm upgrade --install openkcloud-portal charts/openkcloud-portal \
  -n openkcloud-mnt --set global.image.tag=$(git rev-parse --short HEAD)
```
상세 절차·검증·롤백은 [`docs/포털_배포_가이드.md`](docs/포털_배포_가이드.md).

## DB
- PostgreSQL 17 (CloudNativePG, ns `openkcloud-mnt`) - [`docs/포털DB_PostgreSQL_설치.md`](docs/포털DB_PostgreSQL_설치.md)
- 스키마/시드: `MNT-CORE/db/ddl.sql`, `MNT-CORE/db/seed.sql`, 마이그레이션 `MNT-CORE/db/migration_*.sql`
- 새 DB에는 [`MNT-CORE/db/apply_all.sh`](MNT-CORE/db/apply_all.sh)로 필요한 SQL 11개를 순서대로 한 번에 적용합니다.
- 이미 운영 중인 DB에는 [`MNT-CORE/db/menu_unconnected_remove.sql`](MNT-CORE/db/menu_unconnected_remove.sql)을 한 번 실행해 노출하지 않는 화면의 메뉴 13개를 정리합니다(메뉴 50개 → 37개, 여러 번 실행해도 결과가 같음).
  ```bash
  psql "postgresql://portal_user:<비밀번호>@<DB 주소>:5432/openkcloud_portal" -f MNT-CORE/db/menu_unconnected_remove.sql
  ```
  이 SQL을 실행하지 않아도 사이드바와 주소 접근은 닫힙니다. 메뉴 관리 화면의 목록까지 맞출 때 실행합니다.

## 릴리즈
| 버전 | 일자 | 내용 |
|---|---|---|
| v0.2.0 | 2026-11-26 | openKcloud 3차 통합 릴리즈 - MSA 백엔드 실연동, Keycloak 인증, Temporal 프로비저닝 |

v0.2.0 이후 main에 반영한 변경은 다음과 같습니다.

| 일자 | 내용 | 적용 전 | 적용 후 |
|---|---|---|---|
| 2026-12-04 | 데모 실행과 화면별 연동 현황 문서 추가 | 로그인과 백엔드가 있어야 화면 확인 가능 | `npm run demo`로 로그인 없이 화면 확인, [`docs/화면별_연동_현황.md`](docs/화면별_연동_현황.md) 제공 |
| 2026-12-05 | 연동을 마치지 않은 화면의 노출 중단 | 포털 DB 메뉴 50개, 연동 전 화면 12개가 메뉴 또는 주소로 열림 | 포털 DB 메뉴 37개, 해당 화면은 메뉴에서 빠지고 주소 접근 시 첫 화면으로 이동 |
| 2026-12-05 | 화면 안 고정 값 정리 | 인프라 모니터링, 학습의 실험, 노트북 IDE 화면에 응답과 무관한 고정 값 표시 | 백엔드 응답만 표시하고, 응답이 없으면 「응답 없음」 또는 연결 안내 표시 |

## 문의
오케스트로㈜ - openKcloud 통합 관리 포털 담당
