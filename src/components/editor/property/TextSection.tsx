/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps } from '@/engine/Types';
import { DISCRETE_EDIT, type PropertyChangeHandler } from './types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NumberInput } from '@/components/ui/number-input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/core/utils';

import { AlignCenter, AlignLeft, AlignRight, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, CaseLower, CaseSensitive, CaseUpper, Maximize2, Minimize2, StretchHorizontal, StretchVertical } from 'lucide-react';
import { commitNumber } from '@/lib/interaction/numericEntry';

export interface TextSectionProps {
    props: Partial<ObjectProps>;
    primaryType: string;
    allSameType: boolean;
    handleChange: PropertyChangeHandler;
}

/** Content, typeface, alignment and spacing for a text object. */
export function TextSection({
    props,
    primaryType,
    allSameType,
    handleChange,
}: TextSectionProps) {
    return (
        <>
            {allSameType && primaryType === 'text' && (
              <>
                <Separator className="my-4" />
                <div className="space-y-3">
                  <h4 className="text-xs font-medium text-muted-foreground uppercase">Text</h4>

                  <div className="space-y-1">
                    <Label htmlFor="text" className="text-xs">Text Content</Label>
                    <textarea
                      id="text"
                      value={props.text || ''}
                      placeholder={props.text === undefined ? "Mixed" : ""}
                      onChange={(e) => handleChange('text', e.target.value)}
                      className="text-sm placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground dark:bg-input/60 border border-border w-full min-w-0 rounded-[2px] bg-transparent px-2 py-1 shadow-xs transition-[color,box-shadow] outline-none disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[2px] resize-y min-h-[60px]"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Font Family</Label>
                    <Select
                      value={props.fontFamily || 'Montserrat'}
                      onValueChange={(v) => handleChange('fontFamily', v, DISCRETE_EDIT)}
                    >
                      <SelectTrigger className="h-8 w-full text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Montserrat">Montserrat</SelectItem>
                        <SelectItem value="Inter">Inter</SelectItem>
                        <SelectItem value="Roboto">Roboto</SelectItem>
                        <SelectItem value="sans-serif">Sans Serif</SelectItem>
                        <SelectItem value="serif">Serif</SelectItem>
                        <SelectItem value="monospace">Monospace</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Style</Label>
                    <Select
                      value={String(props.fontWeight || '400')}
                      onValueChange={(v) => handleChange('fontWeight', v, DISCRETE_EDIT)}
                    >
                      <SelectTrigger className="h-8 text-xs w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="100">Thin 100</SelectItem>
                        <SelectItem value="300">Light 300</SelectItem>
                        <SelectItem value="400">Regular 400</SelectItem>
                        <SelectItem value="500">Medium 500</SelectItem>
                        <SelectItem value="700">Bold 700</SelectItem>
                        <SelectItem value="900">Black 900</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="fontSize" className="text-xs">Size</Label>
                    <NumberInput
                      id="fontSize"
                      type="number"
                      step="1"
                      min="1"
                      value={props.fontSize !== undefined ? props.fontSize : 16}
                      onChange={(e) => {
                        // A blank commits nothing, so the box keeps showing what the
                        // object holds. It used to write the panel's own mirror
                        // instead of the document — the field went empty, the
                        // object kept its value, and the next refresh from the
                        // store put the number back.
                        commitNumber(e.target.value, v => handleChange('fontSize', Math.round(v)), { property: 'fontSize' });
                      }}
                      className="h-8 text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Text align</Label>
                    <div className="flex gap-1">
                      {([
                        { value: 'left', icon: AlignLeft },
                        { value: 'center', icon: AlignCenter },
                        { value: 'right', icon: AlignRight },
                      ] as const).map(({ value, icon: Icon }) => (
                        <Button
                          key={value}
                          variant="ghost"
                          size="icon"
                          className={cn(
                            "h-8 w-8",
                            (props.textAlign || 'center') === value
                              ? "bg-primary/20 text-primary"
                              : "text-muted-foreground"
                          )}
                          onClick={() => handleChange('textAlign', value, DISCRETE_EDIT)}
                        >
                          <Icon className="w-4 h-4" />
                        </Button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Vertical align</Label>
                    <div className="flex gap-1">
                      {([
                        { value: 'top', icon: AlignVerticalJustifyStart },
                        { value: 'middle', icon: AlignVerticalJustifyCenter },
                        { value: 'bottom', icon: AlignVerticalJustifyEnd },
                      ] as const).map(({ value, icon: Icon }) => (
                        <Button
                          key={value}
                          variant="ghost"
                          size="icon"
                          className={cn(
                            "h-8 w-8",
                            (props.verticalAlign || 'middle') === value
                              ? "bg-primary/20 text-primary"
                              : "text-muted-foreground"
                          )}
                          onClick={() => handleChange('verticalAlign', value, DISCRETE_EDIT)}
                        >
                          <Icon className="w-4 h-4" />
                        </Button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Auto resize</Label>
                    <div className="flex gap-1">
                      {([
                        { value: 'horizontal', icon: StretchHorizontal },
                        { value: 'vertical', icon: StretchVertical },
                        { value: 'both', icon: Maximize2 },
                        { value: 'none', icon: Minimize2 },
                      ] as const).map(({ value, icon: Icon }) => (
                        <Button
                          key={value}
                          variant="ghost"
                          size="icon"
                          className={cn(
                            "h-8 w-8",
                            (props.autoResize || 'both') === value
                              ? "bg-primary/20 text-primary"
                              : "text-muted-foreground"
                          )}
                          onClick={() => handleChange('autoResize', value, DISCRETE_EDIT)}
                        >
                          <Icon className="w-4 h-4" />
                        </Button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="lineHeight" className="text-xs">Line height</Label>
                    <Input
                      id="lineHeight"
                      type="text"
                      value={props.lineHeight !== undefined ? `${Math.round(props.lineHeight * 100)}%` : '120%'}
                      onChange={(e) => {
                        // Typed as text so the per-cent sign can be shown, which
                        // is why the reader parses strictly: `parseFloat` would
                        // have taken "1e" for one.
                        commitNumber(e.target.value.replace('%', ''),
                          v => handleChange('lineHeight', v), { property: 'lineHeight', displayScale: 100 });
                      }}
                      className="h-8"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="letterSpacing" className="text-xs">Letter spacing</Label>
                    <Input
                      id="letterSpacing"
                      type="text"
                      value={props.letterSpacing !== undefined ? `${props.letterSpacing}%` : '0%'}
                      onChange={(e) => {
                        commitNumber(e.target.value.replace('%', ''),
                          v => handleChange('letterSpacing', v));
                      }}
                      className="h-8"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">Case</Label>
                    <div className="flex gap-1">
                      {([
                        { value: 'capitalize', label: 'Aa', icon: CaseSensitive },
                        { value: 'uppercase', label: 'AA', icon: CaseUpper },
                        { value: 'lowercase', label: 'aa', icon: CaseLower },
                      ] as const).map(({ value, icon: Icon }) => (
                        <Button
                          key={value}
                          variant="ghost"
                          size="sm"
                          className={cn(
                            "h-8 px-3 font-semibold text-xs",
                            (props.textTransform || 'capitalize') === value
                              ? "bg-primary/20 text-primary"
                              : "text-muted-foreground"
                          )}
                          onClick={() => {
                            const current = props.textTransform || 'capitalize';
                            handleChange('textTransform', current === value ? 'none' : value, DISCRETE_EDIT);
                          }}
                        >
                          <Icon className="w-4 h-4" />
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}
        </>
    );
}
