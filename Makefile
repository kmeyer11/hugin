.PHONY: up down logs restart import import-dry test

up: ## Build and start the container
	docker compose up -d --build

down: ## Stop the container
	docker compose down

logs:
	docker compose logs -f

restart:
	docker compose restart

import: ## Add new bookmarks from the Safari folder "hugin"
	python3 scripts/import_bookmarks.py

import-dry: ## Show what import would add, without saving
	python3 scripts/import_bookmarks.py --dry-run

test:
	node --test tests/web.test.mjs
	python3 -m unittest discover -s tests
