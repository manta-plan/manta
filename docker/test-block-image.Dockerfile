# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

# The image the backend's integration tests run blocks in: the `test` block
# environment of backend/tests/integration/block_library, whose blocks do no
# modelling. It stands in for block-image.Dockerfile's `block-prefect-runtime`
# stage, with the same Prefect and `runner` on top, but no pixi environment and
# no PyPSA, so the test stack builds it in seconds.
#
# Built from the repo root by compose-test-services.yaml.

FROM prefecthq/prefect:3.8.3-python3.12

# Matches CODE_PATH in runner.deploy.
WORKDIR /app

COPY playbook ./playbook
COPY runner ./runner
COPY backend/tests/integration/block_library /opt/block_library

# playbook first and on its own, as in runner-image.Dockerfile: runner names it as
# a dependency, which pip resolves against what is installed.
RUN mkdir -p /root/.aws \
    && printf '[default]\n' > /root/.aws/config \
    && pip install --no-cache-dir "./playbook[run]" \
    && pip install --no-cache-dir ./runner \
    && python -c "import duckdb; duckdb.execute('INSTALL httpfs')"

ENV PYTHONPATH=/opt/block_library
ENV PLAYBOOK_ENV=test
