"""Keep the permanent paddle build page pointed at the newest complete kit."""
from base64 import b64decode, b64encode
from dataclasses import dataclass
import json
import os
from pathlib import PurePosixPath
import re
import subprocess
from urllib.parse import quote


TAG = re.compile(r"paddle-v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:\.(0|[1-9][0-9]*))?")
START = "<!-- paddle-kit:begin -->"
END = "<!-- paddle-kit:end -->"
GUIDE = "docs/assembly/README.md"


@dataclass(frozen=True)
class Kit:
    version: tuple[int, int, int]
    label: str
    obj: str
    pdf: str


BASELINE = Kit(
    (1, 1, 0), "v1.1", "morsefull-v1.1.obj", "Morse-Paddle-v1.1-Assembly-Manual.pdf"
)


class GithubError(RuntimeError):
    pass


def api(*args, data=None):
    command = ["gh", "api", *args]
    if data is not None:
        command.extend(("--input", "-"))
    response = subprocess.run(
        command, input=json.dumps(data) if data is not None else None,
        capture_output=True, text=True, timeout=60,
    )
    if response.returncode:
        raise GithubError(response.stderr.strip())
    return json.loads(response.stdout)


def release_kit(repository, release):
    tag = release["tag_name"]
    match = TAG.fullmatch(tag)
    if not match or release["prerelease"]:
        return None

    downloads = {".obj": [], ".pdf": []}
    for asset in release["assets"]:
        name = asset["name"]
        suffix = PurePosixPath(name).suffix.lower()
        if suffix in downloads and asset["state"] == "uploaded" and asset["size"] > 0:
            downloads[suffix].append(name)

    if len(downloads[".obj"]) != 1 or len(downloads[".pdf"]) != 1:
        return None

    base = f"https://github.com/{repository}/releases/download/{tag}"
    return Kit(
        tuple(int(part or 0) for part in match.groups()),
        tag.removeprefix("paddle-"),
        f"{base}/{quote(downloads['.obj'][0], safe='')}",
        f"{base}/{quote(downloads['.pdf'][0], safe='')}",
    )


def latest_kit(repository, releases):
    published = (release for release in releases if not release["draft"])
    kits = [kit for release in published if (kit := release_kit(repository, release))]
    return max([*kits, BASELINE], key=lambda kit: (kit.version, kit.label))


def publish_draft(repository, tag, releases):
    if not TAG.fullmatch(tag):
        raise ValueError("Use a hardware tag such as paddle-v1.2 or paddle-v1.2.1.")

    release = next((item for item in releases if item["tag_name"] == tag), None)
    if release is None or release_kit(repository, release) is None:
        raise ValueError("The release needs one uploaded OBJ and one uploaded PDF and must be a stable kit.")

    if not release["draft"]:
        print(f"{tag} is already published. Refreshing the guide.")
        return releases

    published = api(
        "--method", "PATCH", f"repos/{repository}/releases/{release['id']}",
        data={"draft": False, "make_latest": "false"},
    )
    if published["draft"] or published["tag_name"] != tag:
        raise RuntimeError("GitHub did not confirm publication of the hardware release.")
    print(f"Published {tag}.")
    return [published if item["id"] == published["id"] else item for item in releases]


def render_guide(source, kit):
    head, first, section = source.partition(START)
    _, last, tail = section.partition(END)
    if not (first and last and source.count(START) == source.count(END) == 1):
        raise ValueError("Expected one managed Latest paddle kit section.")

    return (
        f"{head}{START}\n"
        f"**Hardware {kit.label}**\n\n"
        f"- [Printable kit (OBJ)]({kit.obj})\n"
        f"- [Illustrated assembly manual (PDF)]({kit.pdf})\n"
        f"{END}{tail}"
    )


def update_guide(repository, branch, kit):
    endpoint = f"repos/{repository}/contents/{GUIDE}"
    for _ in range(3):
        current = api(f"{endpoint}?ref={quote(branch, safe='')}")
        source = b64decode(current["content"]).decode("utf-8")
        updated = render_guide(source, kit)
        if updated == source:
            print(f"The guide already points to hardware {kit.label}.")
            return

        try:
            result = api("--method", "PUT", endpoint, data={
                "branch": branch,
                "sha": current["sha"],
                "message": f"Update latest paddle kit to {kit.label}",
                "content": b64encode(updated.encode()).decode(),
            })
        except GithubError as error:
            if "HTTP 409" not in str(error):
                raise
        else:
            print(f"Updated the guide to hardware {kit.label}: {result['commit']['html_url']}")
            return
    raise RuntimeError("The guide changed during all three attempts. Run the workflow again.")


def main():
    repository = os.environ["GITHUB_REPOSITORY"]
    branch = os.environ["DEFAULT_BRANCH"]
    draft_tag = os.environ.get("PADDLE_DRAFT_TAG", "").strip()
    pages = api("--paginate", "--slurp", f"repos/{repository}/releases?per_page=100")
    releases = [release for page in pages for release in page]
    if draft_tag:
        releases = publish_draft(repository, draft_tag, releases)
    update_guide(repository, branch, latest_kit(repository, releases))


if __name__ == "__main__":
    main()
