JULIA ?= julia
COVERAGE ?= false

# Exclude the browser dependencies, generated sites and local reference tree.
JULIA_SOURCES = ["src", "test", "docs/make.jl"]
ifeq ($(COVERAGE),true)
VITEST_FLAGS = --coverage --coverage.include='src/**/*.ts' --coverage.reporter=text --coverage.reporter=lcovonly
endif

.DEFAULT_GOAL := help
.PHONY: help setup fmt fmt-check typecheck test-julia test-web test check docs build-web test-e2e dev serve demo

help: ## List project commands
	@awk -F ':.*## ' '/^[a-z0-9-]+:.*## / { printf "  %-14s %s\n", $$1, $$2 }' Makefile

setup: ## Install Julia workspace dependencies and the locked web dependencies
	$(JULIA) --project=. -e 'using Pkg; Pkg.instantiate(; workspace = true)'
	cd web && npm ci

fmt: ## Apply JuliaFormatter and Biome
	$(JULIA) --project=test -e 'using JuliaFormatter; format($(JULIA_SOURCES); throw_on_error = true)'
	cd web && npm run fmt

fmt-check: ## Check Julia style and run Biome in CI mode
	$(JULIA) --project=test -e 'using JuliaFormatter; format($(JULIA_SOURCES); overwrite = false, throw_on_error = true) || error("Run make fmt")'
	cd web && npm run lint

typecheck: ## Type-check the browser client
	cd web && npm run typecheck

test-julia: ## Run Julia unit and QA tests
	$(JULIA) --project=. -e 'using Pkg; Pkg.test(; coverage = $(COVERAGE))'

test-web: ## Run Vitest
	cd web && npm test -- $(VITEST_FLAGS)

test: test-julia test-web ## Run both test suites (add COVERAGE=true to instrument them)

check: fmt-check typecheck test ## Run the pre-commit checks

docs: ## Build the Julia manual and browser API reference
	$(JULIA) --project=docs docs/make.jl
	cd web && npm run docs

build-web: ## Build the production browser client
	cd web && npm run build

test-e2e: build-web ## Exercise the production client and Julia server in Chromium
	cd web && env -u NO_COLOR npm run test:e2e

dev: ## Run Vite with live reload alongside a separate make serve process
	cd web && npm run dev

serve: ## Start the Julia server on http://127.0.0.1:8765
	OPENBLAS_NUM_THREADS=1 $(JULIA) --project=. -e 'using OrigamiSim; serve()'

demo: build-web ## Build and serve the demo on http://127.0.0.1:8765
	$(MAKE) serve
