SHELL := /bin/bash
export PATH := $(HOME)/.blood/bin:$(PATH)

# The make that comes with macOS (3.81) looks commands up in the old PATH, so Blood is called by its full path
BLOOD := $(firstword $(wildcard $(HOME)/.blood/bin/blood) blood)

UNAME_S := $(shell uname -s)
ifeq ($(UNAME_S),Darwin)
  export MACOSX_DEPLOYMENT_TARGET ?= 15.0
  CDYLIB_OUT := out/liblede_core.dylib
else
  CDYLIB_OUT := out/liblede_core.so
endif

BIN := out/bloodhush
UI_DIR := ui
PORT ?= 0

.PHONY: help stage verify-abi check lint test test-rust test-blood test-ui test-asan build cdylib package-macos package-linux self-test run ui-server clean

help:
	@echo "Bloodhush build targets (Blood 0.0.28 + unified native/host staticlib):"
	@echo "  make stage       Build native/host (liblede_host.a) and copy into packages/host_ffi/native/"
	@echo "  make verify-abi  Verify staged liblede_host.a ABI matches lede_host.h and package.blood"
	@echo "  make check       Run blood check across workspace"
	@echo "  make lint        Run blood lint across workspace"
	@echo "  make test        Run Rust native/host tests, Blood unit tests, and UI JS syntax checks"
	@echo "  make test-asan   Run Blood unit tests under AddressSanitizer"
	@echo "  make build          Build native Blood executable ($(BIN))"
	@echo "  make cdylib         Build lede_core shared library + C header ($(CDYLIB_OUT))"
	@echo "  make package-macos  Build Bloodhush.app, DMG, tar.gz & SHA256SUMS.txt in out/"
	@echo "  make package-linux  Build bloodhush-linux-x86_64.tar.gz & SHA256SUMS.txt in out/"
	@echo "  make self-test      Run $(BIN) --self-test"
	@echo "  make run         Launch native desktop app ($(BIN) --ui-dir $(UI_DIR))"
	@echo "  make ui-server   Launch localhost HTTP+SSE JSON-RPC UI server (PORT=$(PORT))"
	@echo "  make clean       Remove build artifacts in out/ and native/host/target/"

stage:
	./scripts/stage-native.sh

verify-abi:
	python3 scripts/verify-abi.py --archive packages/host_ffi/native/lib/liblede_host.a

check:
	$(BLOOD) check

lint:
	$(BLOOD) lint

test-rust:
	cd native/host && cargo test && cargo test --release --manifest-path vendor/tinyasr/Cargo.toml --features c-api --target-dir target

test-blood:
	$(BLOOD) test

test-ui:
	for f in ui/js/*.js; do node --check "$$f" || exit 1; done

test: test-rust test-blood test-ui

test-asan:
	$(BLOOD) test --asan

build:
	mkdir -p out
	$(BLOOD) build lede_app.main -o $(BIN)

cdylib:
	mkdir -p out
	$(BLOOD) build lede_core --emit cdylib --emit-header out/lede_core.h -o $(CDYLIB_OUT)

package-macos: build
	./scripts/package-macos.sh

package-linux: build
	./scripts/package-linux.sh

self-test:
	./$(BIN) --self-test

run:
	./$(BIN) --ui-dir $(UI_DIR)

ui-server:
	./$(BIN) --ui-server --port $(PORT) --ui-dir $(UI_DIR)

clean:
	rm -rf out native/host/target
