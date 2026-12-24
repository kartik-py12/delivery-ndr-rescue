# LiveKit Cloud agent image, following the pip variant of LiveKit's Python template
# (https://docs.livekit.io/deploy/agents/builds.md). Python 3.12: the version the tests ran on.
ARG PYTHON_VERSION=3.12
FROM python:${PYTHON_VERSION}-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# Non-root user, as in the template.
ARG UID=10001
RUN adduser --disabled-password --gecos "" --home /home/appuser --shell /sbin/nologin --uid "${UID}" appuser

WORKDIR /home/appuser/app

COPY requirements.txt .
RUN python -m venv /home/appuser/.venv \
    && /home/appuser/.venv/bin/pip install -r requirements.txt
ENV PATH="/home/appuser/.venv/bin:${PATH}"

COPY --chown=appuser:appuser agent.py ./
COPY --chown=appuser:appuser ndr_voice ./ndr_voice

USER appuser

# Fetch model files (VAD, local turn-detector weights) at build time, so a cold start doesn't
# download them while the customer's phone is ringing.
RUN python -m livekit.agents download-files

CMD ["python", "agent.py", "start"]
