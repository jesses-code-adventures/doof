AWS_PROFILE ?= sound-systems

.PHONY: bootstrap media build test release deploy

bootstrap:
	AWS_PROFILE="$(AWS_PROFILE)" python3 scripts/deploy.py bootstrap

media:
	AWS_PROFILE="$(AWS_PROFILE)" python3 scripts/deploy.py media

build:
	bash scripts/build.sh

test:
	blood check --all-errors
	blood test app/ --show-output
	blood lint
	node --experimental-default-type=module tests/platform.test.mjs
	node --experimental-default-type=module tests/bridge.test.mjs
	node --experimental-default-type=module tests/gpu.test.mjs
	node --experimental-default-type=module tests/environment.test.mjs
	python3 -m unittest discover -s tests -p '*_test.py'

release:
	bash scripts/build.sh --production
	python3 scripts/deploy.py release

deploy: release
	AWS_PROFILE="$(AWS_PROFILE)" python3 scripts/deploy.py deploy
