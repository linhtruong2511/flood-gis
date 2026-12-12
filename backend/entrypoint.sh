#!/bin/bash

echo "Running migrations..."
python app/manage.py migrate

echo "Creating superuser..."
python app/manage.py createsuperuser --noinput --username ${DJANGO_SUPERUSER_USERNAME} --email ${DJANGO_SUPERUSER_EMAIL} || true

echo "Starting server..."
python app/manage.py runserver 0.0.0.0:8000