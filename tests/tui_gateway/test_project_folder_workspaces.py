"""A project tree keeps declared folders inside a shared checkout (issue #149086)."""

import subprocess

import pytest

from persistence_assembly import open_persistence, profile_scope
from tests.fixtures.storage_seed import seed_messages, seed_session
from tui_gateway import server


def _call(method, **params):
    reply = server.handle_request({"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
    assert "error" not in reply, reply
    return reply["result"]


def _git(root, *args):
    subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True, timeout=30)


@pytest.mark.parametrize("populated", [False, True], ids=["empty", "with-sessions"])
def test_project_rpcs_keep_declared_folders_in_a_shared_checkout(tmp_path, populated):
    root = tmp_path.resolve() / "checkout"
    app = root / "app"
    nested = app / "ui"
    sibling = root / "application"
    nested.mkdir(parents=True)
    sibling.mkdir()
    _git(root, "init", "-b", "main")
    _git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
         "commit", "--allow-empty", "-m", "fixture")
    folders = {str(app): "App", str(nested): "UI", str(sibling): "Application"}
    project = _call("projects.create", name="Example", folders=list(folders))["project"]
    pid = project["id"]
    for path, label in folders.items():
        _call("projects.add_folder", id=pid, path=path, label=label)
    persisted = next(p for p in _call("projects.list")["projects"] if p["id"] == pid)
    assert {f["path"]: f["label"] for f in persisted["folders"]} == folders

    if populated:
        src = nested / "src"
        src.mkdir()
        with open_persistence(profile_scope()) as store:
            for sid, cwd in (("app-chat", app), ("ui-chat", src)):
                seed_session(store, sid, "cli", cwd=str(cwd), git_repo_root=str(root))
                seed_messages(store, sid, {"role": "user", "content": "fixture"})

    overview = next(p for p in _call("projects.tree")["projects"] if p["id"] == pid)
    entered = _call("projects.project_sessions", project_id=pid)["project"]
    expected_rows = {str(app): ["app-chat"], str(nested): ["ui-chat"], str(sibling): []}
    for node in (overview, entered):
        assert {repo["path"]: repo["label"] for repo in node["repos"]} == folders
        assert node["sessionCount"] == (2 if populated else 0)
        for repo in node["repos"]:
            path = repo["path"]
            assert repo["id"] == path
            wanted = expected_rows[path] if populated else []
            assert repo["sessionCount"] == len(wanted)
            if not wanted:
                assert not repo["groups"]
                continue
            lane, = repo["groups"]
            assert (lane["id"], lane["path"], lane["isMain"], lane["isGit"]) == (
                f"{path}::branch::main", path, True, True)
            assert [row["id"] for row in lane["sessions"]] == (wanted if node is entered else [])
