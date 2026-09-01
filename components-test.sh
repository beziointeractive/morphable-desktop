#!/bin/bash

# Define the components to install
COMPONENTS=(
  "dialog"
  "dropdown-menu"
  "input"
  "label"
  "select"
  "slider"
  "tabs"
  "tooltip"
  "separator"
  "scroll-area"
  "popover"
  "progress"
  "switch"
  "card"
  "alert"
)

echo "🚀 Starting shadcn-ui component installation..."

# Join array elements into a space-separated string
# Using 'latest' version of the shadcn CLI
npx shadcn@latest add "${COMPONENTS[@]}"

if [ $? -eq 0 ]; then
  echo "✅ All components installed successfully!"
else
  echo "❌ Some components failed to install. Please check the logs above."
  exit 1
fi