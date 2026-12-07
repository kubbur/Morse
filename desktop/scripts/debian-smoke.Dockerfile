# Install the actual package, including its declared dependencies, on a clean Debian system.
FROM node:24-trixie-slim
COPY *.deb /tmp/
RUN apt-get update && apt-get install -y --no-install-recommends /tmp/*.deb xvfb xauth fonts-dejavu-core
USER node
WORKDIR /work
ENV MORSE_DESKTOP_TEST_CONTAINER=1
CMD ["xvfb-run", "-a", "node", "tests/smoke.mjs"]
