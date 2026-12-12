"use client";

import { useState, type ReactNode } from "react";
import { CheckIcon, ChevronsUpDown, X } from "lucide-react";
import { cn } from "@meldgrove/ui/utils";
import { Badge } from "@meldgrove/ui/badge";
import { Button } from "@meldgrove/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@meldgrove/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@meldgrove/ui/popover";

export type PickerOption = { value: string; label: string; hint?: string };

/**
 * Chooses one or several options from a searchable list. Chosen options show
 * as removable badges (`multiple`) or as the button's text. With `onSearch`,
 * the caller filters the options (server search); otherwise the list does.
 */
export function OptionPicker(props: {
  id?: string;
  options: PickerOption[];
  value: string[];
  onChange: (value: string[]) => void;
  multiple?: boolean;
  /** Labels of chosen values that are not among the options (inactive, or not found by the search). */
  labels?: Record<string, string>;
  placeholder: string;
  searchPlaceholder: string;
  emptyText: string;
  clearLabel?: string;
  onSearch?: (query: string) => void;
  invalid?: boolean;
  disabled?: boolean;
  footer?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const labelOf = (value: string) =>
    props.options.find((option) => option.value === value)?.label ?? props.labels?.[value] ?? value;
  const toggle = (value: string) => {
    if (!props.multiple) {
      props.onChange(props.value[0] === value ? [] : [value]);
      setOpen(false);
      return;
    }
    props.onChange(
      props.value.includes(value) ? props.value.filter((item) => item !== value) : [...props.value, value],
    );
  };
  const single = !props.multiple && props.value[0] !== undefined ? labelOf(props.value[0]) : undefined;

  return (
    <div className="flex flex-col gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={props.id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-invalid={props.invalid || undefined}
            disabled={props.disabled}
            className="w-full justify-between font-normal"
          >
            <span className={cn("truncate", single ? undefined : "text-muted-foreground")}>
              {single ?? props.placeholder}
            </span>
            <ChevronsUpDown className="opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0" align="start">
          <Command shouldFilter={!props.onSearch}>
            <CommandInput placeholder={props.searchPlaceholder} onValueChange={props.onSearch} />
            <CommandList>
              <CommandEmpty>{props.emptyText}</CommandEmpty>
              <CommandGroup>
                {props.options.map((option) => {
                  const chosen = props.value.includes(option.value);
                  return (
                    <CommandItem
                      key={option.value}
                      value={`${option.label} ${option.hint ?? ""} ${option.value}`}
                      onSelect={() => toggle(option.value)}
                    >
                      <CheckIcon className={cn(chosen ? "opacity-100" : "opacity-0")} />
                      <span className="truncate">{option.label}</span>
                      {option.hint ? (
                        <span className="text-muted-foreground ml-auto truncate text-xs">{option.hint}</span>
                      ) : null}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
            {props.footer}
          </Command>
        </PopoverContent>
      </Popover>
      {props.multiple && props.value.length > 0 ? (
        <ul className="flex flex-wrap gap-1">
          {props.value.map((value) => (
            <li key={value}>
              <Badge variant="secondary" className="gap-1 pr-1">
                {labelOf(value)}
                <button
                  type="button"
                  className="hover:bg-muted-foreground/20 rounded-full p-0.5"
                  aria-label={`${props.clearLabel ?? "Remove"}: ${labelOf(value)}`}
                  disabled={props.disabled}
                  onClick={() => toggle(value)}
                >
                  <X className="size-3" />
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
      {!props.multiple && single && props.clearLabel ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto self-start p-0"
          disabled={props.disabled}
          onClick={() => props.onChange([])}
        >
          {props.clearLabel}
        </Button>
      ) : null}
    </div>
  );
}
