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
#
# datarecord reaches an s3:// store through DuckDB's httpfs and aws extensions: httpfs
# reads the files, and aws builds the S3 secret from the AWS_* variables of the
# container. Both are installed here, as otherwise every throwaway block container
# downloads them before it reads anything.
RUN mkdir -p /root/.aws \
    && printf '[default]\n' > /root/.aws/config \
    && pip install --no-cache-dir "./playbook[run]" \
    && pip install --no-cache-dir ./runner \
    && python -c "import duckdb; [duckdb.install_extension(name) for name in ('httpfs', 'aws')]"

ENV PYTHONPATH=/opt/block_library
ENV PLAYBOOK_ENV=test
# The key comes from the AWS_* variables alone. Without this, the AWS SDK also asks
# the EC2 instance metadata service for a region, and waits seconds for an answer
# that never comes outside AWS, in every block container.
ENV AWS_EC2_METADATA_DISABLED=true
