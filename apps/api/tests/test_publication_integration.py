"""Publication boundaries against a disposable PostgreSQL database."""
# ruff: noqa: F811 -- pytest fixtures are imported for test parameter injection

from io import BytesIO

import pytest
from PIL import Image
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker

from app.core import storage
from app.core.storage import (
    DatabaseProfileImageStore,
    LocalProfileImageStore,
    get_image_store,
)
from app.main import app
from app.models.hosting import StoredImage
from app.models.owner import PortfolioPublication
from app.models.project import Project
from tests.test_neon_ownership_integration import accounts  # noqa: F401


@pytest.fixture
def database_media(integration_db, monkeypatch):
    """Production parity: image bytes live in PostgreSQL instead of on disk."""
    if integration_db is None:
        pytest.skip("requires --run-integration and TEST_DATABASE_ADMIN_URL")
    engine = create_engine(integration_db)
    monkeypatch.setattr(storage, "SessionLocal", sessionmaker(bind=engine))
    app.dependency_overrides[get_image_store] = lambda: DatabaseProfileImageStore()
    try:
        yield engine
    finally:
        app.dependency_overrides.pop(get_image_store, None)
        engine.dispose()


class _CleanupFailureStore(LocalProfileImageStore):
    """Delete always fails, simulating a post-commit media cleanup outage."""

    def delete(self, filename: str) -> None:
        raise RuntimeError("cleanup unavailable")


def prepare(client, headers):
    assert (
        client.patch(
            "/api/v1/resume/profile",
            headers=headers,
            json={"name": "Original", "headline": "Engineer", "introduction": "An introduction."},
        ).status_code
        == 200
    )
    return client.get("/api/v1/portfolio", headers=headers).json()


def publish(client, headers, state=None):
    state = state or client.get("/api/v1/portfolio", headers=headers).json()
    return client.post(
        "/api/v1/portfolio/publish", headers=headers, json={"revision": state["revision"]}
    )


def test_new_drafts_are_private_on_all_public_paths(accounts):
    client, _, ids, (a, b) = accounts
    prepare(client, a)
    for path in (
        f"/api/v1/public/users/{ids[0]}/resume",
        f"/api/v1/public/users/{ids[0]}/projects",
        f"/api/v1/public/users/{ids[0]}/about",
        f"/api/v1/public/users/{ids[0]}/skills",
        f"/api/v1/public/users/{ids[0]}/experience",
        f"/api/v1/public/users/{ids[0]}/education",
        f"/api/v1/public/users/{ids[0]}/contact",
        f"/api/v1/resume?user_id={ids[0]}",
        f"/api/v1/projects?user_id={ids[0]}",
    ):
        assert client.get(path).status_code == 404
        assert client.get(path, headers=b).status_code == 404
    assert client.get("/api/v1/portfolio").status_code == 401
    assert client.post("/api/v1/portfolio/publish", json={"revision": 0}).status_code == 401
    assert publish(client, b).status_code == 400
    assert client.get("/api/v1/portfolio", headers=b).json()["is_published"] is False


def test_publish_update_conflict_unpublish_and_owner_isolation(accounts):
    client, engine, ids, (a, b) = accounts
    state = prepare(client, a)
    group = client.post(
        "/api/v1/resume/skills", headers=a, json={"label": "Languages", "items": ["Python"]}
    ).json()
    client.post(
        "/api/v1/projects",
        headers=a,
        json={"slug": "example", "title": "Original", "summary": "Description", "technologies": []},
    )
    assert publish(client, a, state).status_code == 409
    response = publish(client, a)
    assert response.status_code == 200
    assert response.json()["has_unpublished_changes"] is False
    public = f"/api/v1/public/users/{ids[0]}"
    assert client.get(public + "/resume").json()["skills"][0]["items"][0]["item"] == "Python"
    assert client.get(public + "/resume").json()["skills"][0]["id"] != group["id"]
    client.patch("/api/v1/resume/profile", headers=a, json={"name": "Draft"})
    client.delete("/api/v1/projects/example", headers=a)
    assert client.get(public + "/resume").json()["profile"]["name"] == "Original"
    assert len(client.get(public + "/projects").json()["items"]) == 1
    assert client.get("/api/v1/portfolio", headers=a).json()["has_unpublished_changes"]
    assert client.get("/api/v1/resume", headers=b).json()["profile"]["name"] == ""
    assert (
        client.post(
            "/api/v1/portfolio/publish", headers=b, json={"revision": 0, "owner_id": ids[0]}
        ).status_code
        == 400
    )
    assert publish(client, a).status_code == 200
    assert client.get(public + "/resume").json()["profile"]["name"] == "Draft"
    assert client.get(public + "/projects").json()["items"] == []
    state = client.get("/api/v1/portfolio", headers=a).json()
    assert (
        client.post(
            "/api/v1/portfolio/unpublish", headers=a, json={"revision": state["revision"]}
        ).status_code
        == 200
    )
    assert client.get(public + "/resume").status_code == 404
    assert client.get("/api/v1/resume", headers=a).json()["profile"]["name"] == "Draft"
    assert publish(client, a).status_code == 200
    with Session(engine) as db:
        snapshot = db.scalar(
            select(PortfolioPublication.snapshot_owner_id).where(
                PortfolioPublication.owner_id == ids[0]
            )
        )
    assert client.get(f"/api/v1/public/users/{snapshot}/resume").status_code == 404


def test_published_section_endpoints_match_aggregate(accounts):
    client, _, ids, (a, _) = accounts
    prepare(client, a)
    client.patch(
        "/api/v1/resume/profile",
        headers=a,
        json={"about": "About me", "location": "Remote"},
    )
    group = client.post(
        "/api/v1/resume/skills", headers=a, json={"label": "Languages", "items": ["Python"]}
    ).json()
    assert (
        client.post(
            "/api/v1/resume/experience",
            headers=a,
            json={
                "slug": "engineer",
                "role": "Data Engineer",
                "organization": "Acme",
                "started": "2020-01",
                "current": True,
                "highlights": ["Built pipelines"],
            },
        ).status_code
        == 201
    )
    assert (
        client.post(
            "/api/v1/resume/education",
            headers=a,
            json={
                "slug": "degree",
                "qualification": "BSc",
                "institution": "University",
                "started": "2015",
                "ended": "2019",
            },
        ).status_code
        == 201
    )
    client.patch(
        "/api/v1/resume/contact",
        headers=a,
        json={"email": "ada@example.com", "phone": "+15555550100"},
    )
    assert (
        client.post(
            "/api/v1/resume/contact/links",
            headers=a,
            json={"label": "GitHub", "url": "https://github.com/example"},
        ).status_code
        == 201
    )
    assert publish(client, a).status_code == 200

    public = f"/api/v1/public/users/{ids[0]}"
    aggregate = client.get(public + "/resume").json()
    assert client.get(public + "/about").json() == aggregate["profile"]
    assert client.get(public + "/skills").json() == {"items": aggregate["skills"]}
    assert client.get(public + "/experience").json() == {"items": aggregate["experience"]}
    assert client.get(public + "/education").json() == {"items": aggregate["education"]}
    assert client.get(public + "/contact").json() == aggregate["contact"]
    assert client.get(public + "/skills").json()["items"][0]["id"] != group["id"]


def test_section_endpoints_isolate_owners(accounts):
    client, _, ids, (a, b) = accounts
    prepare(client, a)
    assert publish(client, a).status_code == 200
    prepare(client, b)
    client.patch("/api/v1/resume/profile", headers=b, json={"name": "Second owner"})
    assert publish(client, b).status_code == 200

    assert client.get(f"/api/v1/public/users/{ids[0]}/about").json()["name"] == "Original"
    assert client.get(f"/api/v1/public/users/{ids[1]}/about").json()["name"] == "Second owner"
    assert client.get(f"/api/v1/public/users/{ids[0]}/skills").json() == {"items": []}
    assert client.get(f"/api/v1/public/users/{ids[1]}/skills").json() == {"items": []}


def test_section_endpoints_serve_the_configured_default_owner(accounts, monkeypatch):
    from app.db import tenant

    client, _, ids, (a, _) = accounts
    prepare(client, a)
    assert publish(client, a).status_code == 200
    monkeypatch.setattr(tenant.settings, "PUBLIC_PORTFOLIO_USER_ID", ids[0])

    assert client.get("/api/v1/public/about").json()["name"] == "Original"
    assert client.get("/api/v1/public/skills").json() == {"items": []}
    assert client.get("/api/v1/public/contact").status_code == 200


def test_published_images_survive_draft_replacement_and_removal(accounts, tmp_path):
    client, _, ids, (a, _) = accounts
    store = LocalProfileImageStore(tmp_path)
    app.dependency_overrides[get_image_store] = lambda: store
    try:
        prepare(client, a)

        def upload(color):
            stream = BytesIO()
            Image.new("RGB", (20, 20), color).save(stream, format="PNG")
            return client.put(
                "/api/v1/resume/profile/avatar",
                headers=a,
                files={"file": ("portrait.png", stream.getvalue(), "image/png")},
            )

        assert upload("red").status_code == 200
        client.post(
            "/api/v1/projects",
            headers=a,
            json={
                "slug": "with-image",
                "title": "Screenshot project",
                "summary": "Description",
                "technologies": [],
            },
        )
        stream = BytesIO()
        Image.new("RGB", (20, 20), "green").save(stream, format="PNG")
        assert (
            client.put(
                "/api/v1/projects/with-image/screenshot",
                headers=a,
                files={"file": ("project.png", stream.getvalue(), "image/png")},
            ).status_code
            == 200
        )
        assert publish(client, a).status_code == 200
        about = client.get(f"/api/v1/public/users/{ids[0]}/about")
        assert about.status_code == 200
        assert about.json()["avatar_url"] == (
            f"/api/v1/public/users/{ids[0]}/resume/profile/avatar"
        )
        screenshot_url = f"/api/v1/public/users/{ids[0]}/projects/with-image/screenshot"
        listing = client.get(f"/api/v1/public/users/{ids[0]}/projects").json()
        assert listing["items"][0]["screenshot_url"] == screenshot_url
        screenshot = client.get(screenshot_url).content
        assert client.delete("/api/v1/projects/with-image", headers=a).status_code == 204
        assert client.get(screenshot_url).content == screenshot
        url = f"/api/v1/public/users/{ids[0]}/resume/profile/avatar"
        original = client.get(url).content
        assert upload("blue").status_code == 200
        assert client.get(url).content == original
        assert client.delete("/api/v1/resume/profile/avatar", headers=a).status_code == 204
        assert client.get(url).content == original
        assert publish(client, a).status_code == 200
        assert client.get(url).status_code == 404
        assert client.get(screenshot_url).status_code == 404
    finally:
        app.dependency_overrides.pop(get_image_store, None)


def test_failed_publish_keeps_previous_publication_intact(accounts, monkeypatch):
    from sqlalchemy import delete
    from sqlalchemy.exc import SQLAlchemyError

    from app.api.v1 import portfolio
    from app.models.resume import Profile

    client, _, ids, (a, _) = accounts
    prepare(client, a)
    assert publish(client, a).status_code == 200
    client.patch("/api/v1/resume/profile", headers=a, json={"name": "Private revision"})

    def fail_after_deletion(connection, source, destination):
        connection.execute(delete(Profile).where(Profile.user_id == destination))
        raise SQLAlchemyError("private database details")

    monkeypatch.setattr(portfolio, "copy_content", fail_after_deletion)
    failed = publish(client, a)
    assert failed.status_code == 503
    assert "private database details" not in failed.text
    public = client.get(f"/api/v1/public/users/{ids[0]}/resume")
    assert public.status_code == 200
    assert public.json()["profile"]["name"] == "Original"
    assert client.get("/api/v1/portfolio", headers=a).json()["has_unpublished_changes"]


def screenshot_project(client, headers):
    assert (
        client.post(
            "/api/v1/projects",
            headers=headers,
            json={
                "slug": "with-image",
                "title": "Screenshot project",
                "summary": "Description",
                "technologies": [],
            },
        ).status_code
        == 201
    )
    stream = BytesIO()
    Image.new("RGB", (20, 20), "green").save(stream, format="PNG")
    assert (
        client.put(
            "/api/v1/projects/with-image/screenshot",
            headers=headers,
            files={"file": ("project.png", stream.getvalue(), "image/png")},
        ).status_code
        == 200
    )


def test_publish_after_screenshot_removal_clears_published_screenshot(accounts, database_media):
    client, _, ids, (a, _) = accounts
    prepare(client, a)
    screenshot_project(client, a)
    assert publish(client, a).status_code == 200
    public = f"/api/v1/public/users/{ids[0]}"
    assert client.get(public + "/projects").json()["items"][0]["screenshot_url"]

    with Session(database_media) as db:
        filename = db.scalar(
            select(Project.screenshot_filename).where(
                Project.user_id == ids[0], Project.slug == "with-image"
            )
        )
    assert filename is not None

    assert client.delete("/api/v1/projects/with-image/screenshot", headers=a).status_code == 204
    # The saved draft no longer references the image, but the published
    # snapshot does, so the bytes must survive until the next publish.
    with Session(database_media) as db:
        assert db.get(StoredImage, filename) is not None

    assert publish(client, a).status_code == 200
    assert client.get(public + "/projects").json()["items"][0]["screenshot_url"] is None
    with Session(database_media) as db:
        assert db.get(StoredImage, filename) is None


def test_publish_succeeds_when_media_cleanup_fails(accounts, tmp_path):
    client, _, ids, (a, _) = accounts
    app.dependency_overrides[get_image_store] = lambda: _CleanupFailureStore(tmp_path)
    try:
        prepare(client, a)
        screenshot_project(client, a)
        assert publish(client, a).status_code == 200
        assert client.delete("/api/v1/projects/with-image/screenshot", headers=a).status_code == 204

        # The publish commits before cleanup. A cleanup outage must not turn a
        # committed publish into a 5xx the editor would report as failed.
        response = publish(client, a)
        assert response.status_code == 200
        assert response.json()["has_unpublished_changes"] is False
        listing = client.get(f"/api/v1/public/users/{ids[0]}/projects").json()
        assert listing["items"][0]["screenshot_url"] is None
    finally:
        app.dependency_overrides.pop(get_image_store, None)
