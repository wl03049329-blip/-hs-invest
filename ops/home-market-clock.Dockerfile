FROM python:3.12-slim
WORKDIR /clock
COPY scripts/home_market_clock.py /clock/clock.py
USER 65534:65534
CMD ["python", "-B", "/clock/clock.py"]
