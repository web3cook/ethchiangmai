FROM ghcr.io/foundry-rs/foundry:v1.5.1

USER root
RUN mkdir -p /state && chown foundry:foundry /state
COPY --chmod=755 start.sh fork.sh /usr/local/bin/
RUN ln -s /usr/local/bin/fork.sh /usr/local/bin/fork
USER foundry

EXPOSE 8545
ENTRYPOINT ["start.sh"]
