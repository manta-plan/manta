# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Where `manta` and `python -m manta` start the backend.

Every worker process imports this module before it answers the health checks of the
process that started it, and that process replaces a worker that does not answer within
5 seconds. The app takes about that long to import, so this module imports nothing of
it: `main` does, and a worker imports the app once it answers.
"""


def main() -> None:
    # Inside the function, so a worker that imports this module does not import the app.
    from manta.main import main as serve

    serve()


if __name__ == "__main__":
    main()
